import type { GameSnapshot, Move } from "../../../shared/domain/game-types";
import type {
  ClientMessage,
  ServerMessage,
  ActionRequestMessage,
  ActionAckMessage,
  ActionNackMessage,
  ChatChannel,
  ChatErrorCode,
  LiveGameState,
} from "../../../shared/contracts/websocket-messages";
import {
  GAME_SOCKET_GONE_CLOSE_CODE,
  SEAT_MOVED_CLOSE_CODE,
} from "../../../shared/contracts/websocket-messages";
import type {
  ControllerActionKind,
  ActionRequestPayload,
  ActionNackCode,
} from "../../../shared/contracts/controller-actions";
import { UPDATE_NEEDED_CLOSE_CODE } from "../../../shared/contracts/app-build";
import { fateOf, keepMove, type KeptMove } from "@/lib/kept-move";
import { isPhoneApp } from "@/lib/on-phone";
import { openSiteSocket } from "@/lib/site-socket";

/**
 * What the page can tell the player about the connection.
 *
 * "reconnecting" is the state that did not exist before board 97f9d99c: a
 * closed game socket was permanent and silent, so the page went on rendering a
 * live game it could no longer send to or hear from.
 *
 * "gone" is final: the server no longer holds this game (it closed the socket
 * with GAME_SOCKET_GONE_CLOSE_CODE), so no reconnect can bring it back.
 *
 * "moved" is final too: this seat was opened in another tab or device, which
 * got new credentials (SEAT_MOVED_CLOSE_CODE), so this socket's token is dead.
 */
export type TransportState =
  | "connecting"
  | "open"
  | "reconnecting"
  | "gone"
  | "moved";

export interface GameClientHandlers {
  onTransportState?: (state: TransportState) => void;
  onState?: (state: LiveGameState) => void;
  onMatchStatus?: (snapshot: GameSnapshot) => void;
  onWelcome?: (socketId: string) => void;
  onRematchOffer?: (playerId: number) => void;
  onRematchRejected?: (playerId: number) => void;
  onRematchStarted?: (payload: {
    newGameId: string;
    seat?: { token: string; socketToken: string };
  }) => void;
  onDrawOffer?: (playerId: number) => void;
  onDrawRejected?: (playerId: number) => void;
  onTakebackOffer?: (playerId: number) => void;
  onTakebackRejected?: (playerId: number) => void;
  onChatMessage?: (message: {
    channel: ChatChannel;
    senderId: string;
    senderName: string;
    text: string;
    timestamp: number;
  }) => void;
  onChatError?: (error: { code: ChatErrorCode; message: string }) => void;
  onError?: (message: string) => void;
  /** A finished turn that the server's board does not show yet; null when none. */
  onKeptMove?: (kept: KeptMoveReport | null) => void;
  /** It was not played. `reason`: the server's own words, or null. */
  onMoveDropped?: (reason: string | null) => void;
}

export type ActionRequestOutcome =
  | { kind: "ack" }
  | {
      kind: "nack";
      code: ActionNackCode;
      message?: string;
      retryable?: boolean;
    }
  | { kind: "transport-error"; message?: string };

/**
 * What became of the player's last finished turn.
 * - unsent: it waits for the connection; the server cannot have it.
 * - unanswered: it was sent, and then the connection was lost.
 * - sending: it is on its way.
 */
export interface KeptMoveReport {
  move: Move;
  status: "unsent" | "unanswered" | "sending";
}

interface InflightActionRequest {
  action: ControllerActionKind;
  resolve: (outcome: ActionRequestOutcome) => void;
  timeoutId: number;
}

const ACTION_RESPONSE_TIMEOUT_MS = 5000;

/**
 * How long to wait before each reconnect attempt, in order; the last entry
 * repeats for as long as the outage lasts.
 *
 * The delay is capped and the ATTEMPT COUNT is not. A fixed cap would strand a
 * player whose outage outlived it - a lift, a tunnel, a laptop asleep over
 * lunch - and leaving them on a board that can never recover is the fault this
 * whole change exists to remove. Giving up is only honest with a visible
 * gave-up state and a Retry the player can press, which is more machinery than
 * the problem needs.
 */
const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000, 10000] as const;

/**
 * How long a kept move waits for a sign of life, in order; the last repeats. The
 * first is short, as the clock runs. They grow, or a slow network would lose each
 * connection before it can answer.
 */
const NO_ANSWER_MS = [5000, 10000, 20000, 30000] as const;

const reconnectDelayFor = (attempt: number): number =>
  RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];

export class GameClient {
  private socket: WebSocket | null = null;
  private handlers: GameClientHandlers = {};
  private readonly inflightRequests = new Map<string, InflightActionRequest>();
  private pingInterval: number | null = null;
  /**
   * Which attempt owns the client right now.
   *
   * Every listener captures the generation it was registered for and ignores
   * anything that does not match. A websocket keeps delivering to its own
   * listeners after it has been replaced, so without this a dying socket's
   * close event would clear the LIVE socket's ping timer and start a second
   * reconnect chain beside the one already running.
   */
  private generation = 0;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private closedByClient = false;
  private connected = false;
  private kept: KeptMove | null = null;
  /** The newest state of this game, on any connection. */
  private lastState: LiveGameState | null = null;
  /** This connection has brought a state, so it is known what the server has. */
  private heardState = false;
  /** The kept move went out on this connection. */
  private sentHere = false;
  /** Pongs come in the order of the pings, so counting names them. */
  private pings = 0;
  private pongs = 0;
  /** The ping that went after the kept move: its pong proves that it was heard. */
  private provingPing = 0;
  private noAnswerTimer: number | null = null;
  private noAnswerRounds = 0;

  constructor(
    private readonly params: {
      gameId: string;
      socketToken: string;
    },
  ) {}

  /**
   * Idempotent: a second call is ignored rather than opening a rival socket.
   */
  connect(handlers: GameClientHandlers): void {
    if (this.connected) {
      return;
    }
    this.connected = true;
    this.handlers = handlers;
    if (typeof window === "undefined") {
      handlers.onError?.("WebSocket not available in this environment.");
      return;
    }
    this.openSocket("connecting");
    window.addEventListener("online", this.retryNow);
    document.addEventListener("visibilitychange", this.retryNow);
  }

  /** The network or the person is back: do not wait for the next try. */
  private readonly retryNow = (): void => {
    if (this.reconnectTimer === null) return;
    if (document.visibilityState !== "visible") return;
    this.clearReconnectTimer();
    this.openSocket("reconnecting");
  };

  private openSocket(reportedState: TransportState): void {
    const generation = ++this.generation;
    console.debug("[game-client] opening websocket", {
      gameId: this.params.gameId,
      generation,
    });
    this.handlers.onTransportState?.(reportedState);
    this.heardState = false;
    this.sentHere = false;
    this.pings = 0;
    this.pongs = 0;
    this.socket = null;
    this.watchForAnswer();
    if (!isPhoneApp()) {
      this.listenTo(this.siteSocket({}), generation);
      return;
    }
    // The app's login is no cookie, so a socket needs a ticket, a new one each time.
    import("@/lib/phone-login")
      .then(({ socketTicket }) => socketTicket())
      .then(
        (ticket) => {
          if (generation !== this.generation || this.closedByClient) return;
          this.listenTo(this.siteSocket(ticket ? { ticket } : {}), generation);
        },
        (error: unknown) => {
          if (generation !== this.generation || this.closedByClient) return;
          console.warn("[game-client] no ticket", error);
          this.connectionLost();
          this.scheduleReconnect();
        },
      );
  }

  private siteSocket(login: { ticket?: string }): WebSocket {
    return openSiteSocket(`/ws/games/${this.params.gameId}`, {
      token: this.params.socketToken,
      ...login,
    });
  }

  private listenTo(socket: WebSocket, generation: number): void {
    this.socket = socket;
    socket.addEventListener("open", () => {
      if (generation !== this.generation) return;
      console.debug("[game-client] websocket open", {
        gameId: this.params.gameId,
        generation,
      });
      // A reconnect that reached "open" costs the next outage nothing: the
      // schedule restarts at its shortest delay.
      this.reconnectAttempt = 0;
      this.handlers.onTransportState?.("open");
      // Start ping interval to keep the connection alive through idle timeouts
      this.pingInterval = window.setInterval(() => {
        if (this.socket?.readyState === WebSocket.OPEN) this.ping();
      }, 30000);
    });
    socket.addEventListener("message", (event) => {
      if (generation !== this.generation) return;
      const raw = typeof event.data === "string" ? event.data : null;
      if (!raw) return;
      try {
        const payload = JSON.parse(raw) as ServerMessage;
        if (payload.type === "state") {
          console.debug("[game-client] received state", {
            gameId: this.params.gameId,
            turn: payload.state.turn,
            moveCount: payload.state.moveCount,
          });
          this.hearState(payload.state);
          this.handlers.onState?.(payload.state);
        } else if (payload.type === "pong") {
          this.pongs += 1;
        } else if (payload.type === "move-refused") {
          // The state came before it. A move that is still kept was not played.
          if (this.kept?.positionId === payload.positionId) {
            this.endKeptMove();
            this.handlers.onMoveDropped?.(payload.reason);
          }
        } else if (payload.type === "match-status") {
          console.debug("[game-client] received match status", {
            gameId: this.params.gameId,
            status: payload.snapshot.status,
          });
          this.handlers.onMatchStatus?.(payload.snapshot);
        } else if (payload.type === "welcome") {
          console.debug("[game-client] received welcome", {
            gameId: this.params.gameId,
            socketId: payload.socketId,
          });
          this.handlers.onWelcome?.(payload.socketId);
        } else if (payload.type === "error") {
          this.handlers.onError?.(payload.message);
        } else if (payload.type === "rematch-offer") {
          this.handlers.onRematchOffer?.(payload.playerId);
        } else if (payload.type === "rematch-rejected") {
          this.handlers.onRematchRejected?.(payload.playerId);
        } else if (payload.type === "rematch-started") {
          this.handlers.onRematchStarted?.({
            newGameId: payload.newGameId,
            seat: payload.seat,
          });
        } else if (payload.type === "draw-offer") {
          this.handlers.onDrawOffer?.(payload.playerId);
        } else if (payload.type === "draw-rejected") {
          this.handlers.onDrawRejected?.(payload.playerId);
        } else if (payload.type === "takeback-offer") {
          this.handlers.onTakebackOffer?.(payload.playerId);
        } else if (payload.type === "takeback-rejected") {
          this.handlers.onTakebackRejected?.(payload.playerId);
        } else if (payload.type === "chat-message") {
          this.handlers.onChatMessage?.({
            channel: payload.channel,
            senderId: payload.senderId,
            senderName: payload.senderName,
            text: payload.text,
            timestamp: payload.timestamp,
          });
        } else if (payload.type === "chat-error") {
          this.handlers.onChatError?.({
            code: payload.code,
            message: payload.message,
          });
        } else if (payload.type === "actionAck") {
          this.handleActionAck(payload);
        } else if (payload.type === "actionNack") {
          this.handleActionNack(payload);
        }
      } catch (error) {
        console.error("Failed to parse websocket message", error);
      }
    });
    socket.addEventListener("close", (event) => {
      if (generation !== this.generation) return;
      console.debug("[game-client] websocket closed", {
        gameId: this.params.gameId,
        generation,
        code: event.code,
      });
      this.connectionLost();
      if (this.closedByClient) {
        return;
      }
      if (
        event.code === GAME_SOCKET_GONE_CLOSE_CODE ||
        event.code === UPDATE_NEEDED_CLOSE_CODE
      ) {
        // The game is gone from the server (for example, a restart dropped
        // it). A server that runs another build than the phone app is a new
        // one, so there it is gone too. Retrying would only repeat this
        // refusal forever.
        this.endKeptMove();
        this.handlers.onTransportState?.("gone");
        return;
      }
      if (event.code === SEAT_MOVED_CLOSE_CODE) {
        // Another tab or device holds the seat now; a retry with this token
        // would only be refused.
        this.endKeptMove();
        this.handlers.onTransportState?.("moved");
        return;
      }
      this.scheduleReconnect();
    });
    socket.addEventListener("error", (event) => {
      if (generation !== this.generation) return;
      console.error("[game-client] websocket error", {
        gameId: this.params.gameId,
        readyState: this.socket?.readyState,
        event,
      });
      this.resolveAllInflightAsTransportError("WebSocket error occurred.");
      // No reconnect is started here. A failed socket always follows its error
      // with a close, and starting a chain from both would run two.
    });
  }

  private connectionLost(): void {
    this.clearPingInterval();
    this.clearNoAnswerTimer();
    this.resolveAllInflightAsTransportError("Connection to server closed.");
    this.heardState = false;
    this.sentHere = false;
    this.reportKeptMove();
  }

  private hearState(state: LiveGameState): void {
    this.lastState = state;
    this.heardState = true;
    if (!this.kept) return;
    const fate = fateOf(this.kept, state);
    if (fate === "open") {
      this.sendKeptMove();
      return;
    }
    this.endKeptMove();
    if (fate === "dropped") this.handlers.onMoveDropped?.(null);
  }

  /**
   * Once on each connection, and only when a state on this one has shown that the
   * server still waits for it.
   */
  private sendKeptMove(): void {
    const { kept } = this;
    if (!kept || !this.heardState || this.sentHere) return;
    this.sentHere = true;
    kept.wasSent = true;
    this.send({
      type: "submit-move",
      move: kept.move,
      positionId: kept.positionId,
    });
    this.provingPing = this.ping();
    this.watchForAnswer();
    this.reportKeptMove();
  }

  /**
   * A dead connection can look open for minutes, also one that never brings its
   * first state. With a kept move the page does not wait for that.
   */
  private watchForAnswer(): void {
    this.clearNoAnswerTimer();
    if (!this.kept) return;
    const wait =
      NO_ANSWER_MS[Math.min(this.noAnswerRounds, NO_ANSWER_MS.length - 1)];
    this.noAnswerTimer = window.setTimeout(() => {
      this.noAnswerTimer = null;
      const isHeard = this.sentHere && this.pongs >= this.provingPing;
      this.noAnswerRounds += 1;
      if (isHeard && this.noAnswerRounds < NO_ANSWER_MS.length) {
        // The server has handled the move. Its answer can wait for the database.
        // A new connection brings the board anyway, so do that in the end.
        this.provingPing = this.ping();
        this.watchForAnswer();
        return;
      }
      this.leaveDeadSocket();
    }, wait);
  }

  private leaveDeadSocket(): void {
    const dead = this.socket;
    // Its events do not count from here on: see `generation`.
    this.generation += 1;
    this.connectionLost();
    dead?.close(1000, "No answer");
    this.openSocket("reconnecting");
  }

  private endKeptMove(): void {
    if (!this.kept) return;
    this.kept = null;
    this.sentHere = false;
    this.noAnswerRounds = 0;
    this.clearNoAnswerTimer();
    this.reportKeptMove();
  }

  private reportKeptMove(): void {
    const { kept } = this;
    this.handlers.onKeptMove?.(
      kept && {
        move: kept.move,
        status: this.sentHere
          ? "sending"
          : kept.wasSent
            ? "unanswered"
            : "unsent",
      },
    );
  }

  /** Returns the number of this ping on this connection. */
  private ping(): number {
    this.pings += 1;
    this.send({ type: "ping" });
    return this.pings;
  }

  private scheduleReconnect(): void {
    const delay = reconnectDelayFor(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.handlers.onTransportState?.("reconnecting");
    console.debug("[game-client] scheduling reconnect", {
      gameId: this.params.gameId,
      attempt: this.reconnectAttempt,
      delay,
    });
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closedByClient) return;
      this.openSocket("reconnecting");
    }, delay);
  }

  private send(payload: ClientMessage): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.handlers.onError?.("Socket not connected.");
      return;
    }
    this.socket.send(JSON.stringify(payload));
  }

  sendActionRequest<K extends ControllerActionKind>(
    action: K,
    payload?: ActionRequestPayload<K>,
  ): Promise<ActionRequestOutcome> {
    const requestId = crypto.randomUUID();
    const message: ActionRequestMessage<K> = {
      type: "action-request",
      requestId,
      action,
    };
    if (payload !== undefined) {
      message.payload = payload;
    }

    return new Promise<ActionRequestOutcome>((resolve) => {
      const timeoutId = window.setTimeout(() => {
        this.inflightRequests.delete(requestId);
        resolve({
          kind: "transport-error",
          message: "The server did not acknowledge the action.",
        });
      }, ACTION_RESPONSE_TIMEOUT_MS);

      this.inflightRequests.set(requestId, {
        action,
        resolve,
        timeoutId,
      });

      this.send(message as ClientMessage);
    });
  }

  sendMove(move: Move): void {
    console.debug("[game-client] send move", {
      gameId: this.params.gameId,
      actionCount: move.actions.length,
    });
    if (this.lastState?.positionId === undefined) {
      // A server from before positionId: it would never answer a kept move.
      this.send({ type: "submit-move", move });
      return;
    }
    if (this.kept) return;
    this.kept = keepMove(move, this.lastState);
    this.reportKeptMove();
    this.sendKeptMove();
    // Not between two tries: the next one starts its own watch.
    if (!this.sentHere && this.reconnectTimer === null) this.watchForAnswer();
  }

  sendResign(): void {
    this.send({ type: "resign" });
  }

  sendTakebackOffer(): void {
    this.send({ type: "takeback-offer" });
  }

  sendTakebackAccept(): void {
    this.send({ type: "takeback-accept" });
  }

  sendTakebackReject(): void {
    this.send({ type: "takeback-reject" });
  }

  sendDrawOffer(): void {
    this.send({ type: "draw-offer" });
  }

  sendDrawAccept(): void {
    this.send({ type: "draw-accept" });
  }

  sendDrawReject(): void {
    this.send({ type: "draw-reject" });
  }

  sendRematchOffer(): void {
    this.send({ type: "rematch-offer" });
  }

  sendRematchAccept(): void {
    this.send({ type: "rematch-accept" });
  }

  sendRematchReject(): void {
    this.send({ type: "rematch-reject" });
  }

  sendChatMessage(channel: ChatChannel, text: string): void {
    this.send({ type: "chat-message", channel, text });
  }

  /**
   * A close the caller ASKED for, which must not look like one it suffered.
   *
   * The flag is set and the pending retry cancelled BEFORE the socket is
   * closed, so the close event that follows cannot start a reconnect to a game
   * the page has left.
   */
  close(reason = "unspecified"): void {
    this.closedByClient = true;
    this.endKeptMove();
    window.removeEventListener("online", this.retryNow);
    document.removeEventListener("visibilitychange", this.retryNow);
    this.clearReconnectTimer();
    this.clearPingInterval();
    if (!this.socket) {
      return;
    }
    console.warn("[game-client] close()", {
      gameId: this.params.gameId,
      reason,
      stack: new Error().stack,
    });
    this.socket.close(1000, "Client closing connection");
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearNoAnswerTimer(): void {
    if (this.noAnswerTimer !== null) {
      window.clearTimeout(this.noAnswerTimer);
      this.noAnswerTimer = null;
    }
  }

  private clearPingInterval(): void {
    if (this.pingInterval !== null) {
      window.clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private handleActionAck(message: ActionAckMessage): void {
    const entry = this.inflightRequests.get(message.requestId);
    if (!entry) {
      return;
    }
    window.clearTimeout(entry.timeoutId);
    this.inflightRequests.delete(message.requestId);
    entry.resolve({ kind: "ack" });
  }

  private handleActionNack(message: ActionNackMessage): void {
    const entry = this.inflightRequests.get(message.requestId);
    if (!entry) {
      return;
    }
    window.clearTimeout(entry.timeoutId);
    this.inflightRequests.delete(message.requestId);
    entry.resolve({
      kind: "nack",
      code: message.code,
      message: message.message,
      retryable: message.retryable,
    });
  }

  private resolveAllInflightAsTransportError(reason: string): void {
    if (this.inflightRequests.size === 0) {
      return;
    }
    this.inflightRequests.forEach((entry, requestId) => {
      window.clearTimeout(entry.timeoutId);
      entry.resolve({
        kind: "transport-error",
        message: reason,
      });
      this.inflightRequests.delete(requestId);
    });
  }
}
