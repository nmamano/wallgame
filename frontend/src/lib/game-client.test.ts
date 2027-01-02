import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { GameClient, type TransportState } from "./game-client";
import {
  GAME_SOCKET_GONE_CLOSE_CODE,
  SEAT_MOVED_CLOSE_CODE,
} from "../../../shared/contracts/websocket-messages";
import type { ClientMessage } from "../../../shared/contracts/websocket-messages";
import type { Move } from "../../../shared/domain/game-types";
import { UPDATE_NEEDED_CLOSE_CODE } from "../../../shared/contracts/app-build";

/**
 * Lifecycle tests for board 97f9d99c.
 *
 * Before this, a closed game socket was permanent: measured on 2026-08-16
 * against a local server, restarting the backend left the page with
 * opened=1 closed=1 and no further attempt, still rendering a live game it
 * could not send to.
 *
 * The seam is the browser globals the client uses - `WebSocket` and the timer
 * functions on `window`. Driving those directly keeps the test on the
 * client's own decisions (when to retry, which socket owns the state) instead
 * of on real elapsed time.
 */

interface Listeners {
  open: (() => void)[];
  close: ((event: { code: number }) => void)[];
  error: ((event: unknown) => void)[];
  message: ((event: { data: string }) => void)[];
}

class FakeSocket {
  static instances: FakeSocket[] = [];
  static readonly OPEN = 1;
  readyState = 0;
  closeCalls: { code: number; reason: string }[] = [];
  sent: string[] = [];
  private readonly listeners: Listeners = {
    open: [],
    close: [],
    error: [],
    message: [],
  };

  constructor(public readonly url: string) {
    FakeSocket.instances.push(this);
  }

  addEventListener(type: keyof Listeners, handler: unknown): void {
    (this.listeners[type] as unknown[]).push(handler);
  }

  close(code: number, reason: string): void {
    this.closeCalls.push({ code, reason });
  }

  send(data: string): void {
    this.sent.push(data);
  }

  /** The socket reaching "open" on the wire. */
  emitOpen(): void {
    this.readyState = FakeSocket.OPEN;
    this.listeners.open.forEach((fn) => fn());
  }

  /** The connection ending, for any reason (1006: no close frame). */
  emitClose(code = 1006): void {
    this.readyState = 3;
    this.listeners.close.forEach((fn) => fn({ code }));
  }

  emitMessage(data: string): void {
    this.listeners.message.forEach((fn) => fn({ data }));
  }
}

interface PendingTimeout {
  id: number;
  fn: () => void;
  delay: number;
}

let pendingTimeouts: PendingTimeout[] = [];
let nextTimerId = 1;

const runNextTimeout = (): number => {
  const entry = pendingTimeouts.shift();
  if (!entry) throw new Error("no pending timeout");
  entry.fn();
  return entry.delay;
};

const originalWindow = (globalThis as { window?: unknown }).window;
const originalDocument = (globalThis as { document?: unknown }).document;
/** The listeners on `window` and `document`, by the event's name. */
let pageEvents: Record<string, Set<() => void>> = {};
const originalWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;

beforeEach(() => {
  FakeSocket.instances = [];
  pendingTimeouts = [];
  nextTimerId = 1;
  pageEvents = {};
  (globalThis as { window?: unknown }).window = {
    location: { origin: "http://localhost:5173" },
    dispatchEvent: () => true,
    setTimeout: (fn: () => void, delay: number) => {
      const id = nextTimerId++;
      pendingTimeouts.push({ id, fn, delay });
      return id;
    },
    clearTimeout: (id: number) => {
      pendingTimeouts = pendingTimeouts.filter((entry) => entry.id !== id);
    },
    setInterval: () => nextTimerId++,
    // The keepalive ping is not what these tests measure; its timer is
    // handed out and dropped.
    clearInterval: () => undefined,
    addEventListener: (type: string, fn: () => void) => {
      (pageEvents[type] ??= new Set()).add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => {
      pageEvents[type]?.delete(fn);
    },
  };
  (globalThis as { document?: unknown }).document = {
    ...(globalThis as { window: object }).window,
    visibilityState: "visible",
    querySelector: () => null,
  };
  (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
});

afterEach(() => {
  (globalThis as { window?: unknown }).window = originalWindow;
  (globalThis as { document?: unknown }).document = originalDocument;
  (globalThis as { WebSocket?: unknown }).WebSocket = originalWebSocket;
});

const newClient = () => {
  const states: TransportState[] = [];
  const client = new GameClient({ gameId: "g1", socketToken: "tok" });
  client.connect({ onTransportState: (state) => states.push(state) });
  return { client, states };
};

describe("GameClient in the phone app", () => {
  const TOKEN = "t".repeat(43);
  const realFetch = globalThis.fetch;
  /** One answer for each ticket that the client asks for. */
  let answers: (() => Response)[] = [];
  const until = async (isTrue: () => boolean) => {
    for (const end = Date.now() + 4000; !isTrue(); )
      if (Date.now() > end) throw new Error("it did not happen in 4 s");
      else await new Promise((done) => setTimeout(done, 5));
  };

  beforeEach(() => {
    (globalThis as { document?: { querySelector: unknown } }).document = {
      ...(globalThis as { document?: object }).document,
      querySelector: (tag: string) => ({
        content: tag.includes("server") ? "https://wallgame.io" : "b1",
      }),
    };
    (globalThis as { Capacitor?: unknown }).Capacitor = {
      nativePromise: () => Promise.resolve({ token: TOKEN }),
    };
    globalThis.fetch = (() =>
      Promise.resolve(answers.shift()!())) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    delete (globalThis as { Capacitor?: unknown }).Capacitor;
  });
  const ticket = (name: string) => () => Response.json({ ticket: name });
  const noServer = () => new Response("", { status: 503 });
  const ticketOf = (socket: FakeSocket) =>
    new URL(socket.url).searchParams.get("ticket");

  it("gets a new ticket for each connect, and a lost one is a lost connection", async () => {
    answers = [ticket("one"), noServer, ticket("two")];
    const { states } = newClient();
    expect(FakeSocket.instances).toHaveLength(0);
    await until(() => FakeSocket.instances.length === 1);
    expect(FakeSocket.instances.map(ticketOf)).toEqual(["one"]);
    FakeSocket.instances[0].emitClose();
    runNextTimeout();
    await until(() => pendingTimeouts.length === 1);
    expect(FakeSocket.instances).toHaveLength(1);
    // The longer wait, as after a connect that failed.
    expect(runNextTimeout()).toBe(1000);
    await until(() => FakeSocket.instances.length === 2);
    expect(FakeSocket.instances.map(ticketOf)).toEqual(["one", "two"]);
    expect(states.at(-1)).toBe("reconnecting");
  });

  it("opens no socket when the player has left before the ticket came", async () => {
    answers = [ticket("late")];
    const { client } = newClient();
    client.close();
    await until(() => answers.length === 0);
    // The answer is on its way through the client now.
    await new Promise((done) => setTimeout(done, 20));
    expect(FakeSocket.instances).toHaveLength(0);
  });
});

describe("GameClient reconnection", () => {
  it("reopens after a close it did not ask for", () => {
    const { client, states } = newClient();
    expect(FakeSocket.instances).toHaveLength(1);
    FakeSocket.instances[0].emitOpen();
    FakeSocket.instances[0].emitClose();

    expect(states).toEqual(["connecting", "open", "reconnecting"]);
    expect(pendingTimeouts).toHaveLength(1);
    runNextTimeout();
    expect(FakeSocket.instances).toHaveLength(2);
    void client;
  });

  it("backs off with a capped delay and no attempt limit", () => {
    newClient();
    const delays: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const socket = FakeSocket.instances[FakeSocket.instances.length - 1];
      socket.emitClose();
      delays.push(runNextTimeout());
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 10000, 10000, 10000]);
    // Still trying after the schedule saturates - a long outage must not
    // strand the player on a board that can never recover.
    expect(FakeSocket.instances).toHaveLength(9);
  });

  it("restarts the backoff schedule once a socket opens", () => {
    newClient();
    FakeSocket.instances[0].emitClose();
    expect(runNextTimeout()).toBe(500);
    FakeSocket.instances[1].emitClose();
    expect(runNextTimeout()).toBe(1000);

    FakeSocket.instances[2].emitOpen();
    FakeSocket.instances[2].emitClose();
    expect(runNextTimeout()).toBe(500);
  });

  it("does not reconnect after a close the caller asked for", () => {
    const { client, states } = newClient();
    FakeSocket.instances[0].emitOpen();

    client.close("test disconnect");
    FakeSocket.instances[0].emitClose();

    expect(pendingTimeouts).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(states).not.toContain("reconnecting");
  });

  /**
   * The retry timer is armed BEFORE the page decides to leave. Without the
   * cancel in close(), that timer still fires and attaches a socket to a game
   * nobody is watching.
   */
  it("cancels a retry that is already pending when the caller closes", () => {
    const { client } = newClient();
    FakeSocket.instances[0].emitClose();
    expect(pendingTimeouts).toHaveLength(1);

    client.close("left the page");

    expect(pendingTimeouts).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  /**
   * A replaced socket keeps its own listeners and still delivers. Its close
   * must not speak for the live socket.
   */
  it("ignores a close from a socket that has already been replaced", () => {
    newClient();
    const stale = FakeSocket.instances[0];
    stale.emitClose();
    runNextTimeout();
    const live = FakeSocket.instances[1];
    live.emitOpen();

    stale.emitClose();

    expect(pendingTimeouts).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it("ignores messages from a replaced socket", () => {
    const states: TransportState[] = [];
    const seen: number[] = [];
    const client = new GameClient({ gameId: "g1", socketToken: "tok" });
    client.connect({
      onTransportState: (state) => states.push(state),
      onState: (state) => seen.push(state.moveCount),
    });
    const stale = FakeSocket.instances[0];
    stale.emitClose();
    runNextTimeout();

    stale.emitMessage(
      JSON.stringify({ type: "state", state: { turn: 1, moveCount: 7 } }),
    );

    expect(seen).toEqual([]);
  });

  it("ignores a second connect() instead of opening a rival socket", () => {
    const client = new GameClient({ gameId: "g1", socketToken: "tok" });
    client.connect({});
    client.connect({});
    expect(FakeSocket.instances).toHaveLength(1);
  });
});

describe("GameClient and a game the server no longer holds", () => {
  it.each([
    ["the gone close code", GAME_SOCKET_GONE_CLOSE_CODE],
    ["the refusal of the phone app's build", UPDATE_NEEDED_CLOSE_CODE],
  ])("stops reconnecting and reports gone on %s", (_, code) => {
    const { states } = newClient();
    FakeSocket.instances[0].emitOpen();
    FakeSocket.instances[0].emitClose(code);

    expect(states).toEqual(["connecting", "open", "gone"]);
    expect(pendingTimeouts).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("stops at a reconnect that finds the game gone", () => {
    // A tab open across a server restart: the drop is an ordinary close, the
    // reconnect is answered with the gone code.
    const { states } = newClient();
    FakeSocket.instances[0].emitOpen();
    FakeSocket.instances[0].emitClose();
    runNextTimeout();
    FakeSocket.instances[1].emitOpen();
    FakeSocket.instances[1].emitClose(GAME_SOCKET_GONE_CLOSE_CODE);

    expect(states.at(-1)).toBe("gone");
    expect(pendingTimeouts).toHaveLength(0);
    expect(FakeSocket.instances).toHaveLength(2);
  });
});

describe("GameClient and a seat opened in another tab or device", () => {
  it("stops reconnecting and reports moved on the seat-moved close code", () => {
    // No access request either: a GET without the current token would rotate
    // the seat back, and two such tabs would take it from each other in turn.
    const realFetch = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = (() => {
      requests += 1;
      return Promise.reject(new Error("no request expected"));
    }) as unknown as typeof fetch;
    try {
      const { states } = newClient();
      FakeSocket.instances[0].emitOpen();
      FakeSocket.instances[0].emitClose(SEAT_MOVED_CLOSE_CODE);

      expect(states).toEqual(["connecting", "open", "moved"]);
      expect(pendingTimeouts).toHaveLength(0);
      expect(FakeSocket.instances).toHaveLength(1);
      expect(requests).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

/** a7a9b402: a finished turn is not lost when the connection breaks. */
describe("GameClient and a kept move", () => {
  const MOVE: Move = { actions: [{ type: "cat", target: [0, 2] }] };
  const PLAYED = "Cc4";
  /** A 4x4 board where player 1 moves; `history` holds the notations. */
  const board = (
    positionId: number | undefined,
    history: string[] = [],
    status = "playing",
  ) =>
    JSON.stringify({
      type: "state",
      state: {
        status,
        turn: 1,
        moveCount: history.length,
        positionId,
        config: { boardHeight: 4 },
        history: history.map((notation, index) => ({ index, notation })),
      },
    });
  const refused = (positionId: number, reason: string | null = null) =>
    JSON.stringify({ type: "move-refused", positionId, reason });
  const PONG = JSON.stringify({ type: "pong", timestamp: 0 });

  const play = () => {
    const kept: (string | null)[] = [];
    const dropped: (string | null)[] = [];
    const client = new GameClient({ gameId: "g1", socketToken: "tok" });
    client.connect({
      onKeptMove: (report) => kept.push(report?.status ?? null),
      onMoveDropped: (reason) => dropped.push(reason),
    });
    return { client, kept, dropped };
  };
  const socket = () => FakeSocket.instances[FakeSocket.instances.length - 1];
  const open = (...messages: string[]) => {
    socket().emitOpen();
    messages.forEach((message) => socket().emitMessage(message));
  };
  /** The position ids of the moves that went out on the newest connection. */
  const sentMoves = () =>
    socket()
      .sent.map((raw) => JSON.parse(raw) as ClientMessage)
      .flatMap((message) =>
        message.type === "submit-move" ? [message.positionId] : [],
      );

  it("sends a move once and forgets it when the board shows it", () => {
    const { client, kept, dropped } = play();
    open(board(7, ["a", "b"]));
    client.sendMove(MOVE);
    expect(sentMoves()).toEqual([7]);
    // A state for another reason, for example a gift of time, is no answer.
    socket().emitMessage(board(7, ["a", "b"]));
    expect(sentMoves()).toEqual([7]);
    expect(kept.at(-1)).toBe("sending");
    socket().emitMessage(board(8, ["a", "b", PLAYED]));
    expect(kept.at(-1)).toBeNull();
    expect(dropped).toEqual([]);
    expect(pendingTimeouts).toHaveLength(0);
  });

  it("keeps a move made while the connection is away, and sends it after the board", () => {
    const { client, kept } = play();
    open(board(0));
    socket().emitClose();
    client.sendMove(MOVE);
    expect(kept.at(-1)).toBe("unsent");
    runNextTimeout();
    open();
    expect(sentMoves()).toEqual([]);
    socket().emitMessage(board(0));
    expect(sentMoves()).toEqual([0]);
  });

  it("sends again on a new connection when the server never got it", () => {
    const { client, kept } = play();
    open(board(0));
    client.sendMove(MOVE);
    socket().emitClose();
    expect(kept.at(-1)).toBe("unanswered");
    runNextTimeout();
    open(board(0));
    expect(sentMoves()).toEqual([0]);
  });

  it("does not send again what the server has, also after the opponent's reply", () => {
    const { client, kept, dropped } = play();
    open(board(0));
    client.sendMove(MOVE);
    socket().emitClose();
    runNextTimeout();
    open(board(2, [PLAYED, "b"]));
    expect(sentMoves()).toEqual([]);
    expect(kept.at(-1)).toBeNull();
    expect(dropped).toEqual([]);
  });

  it("knows a move that won, also when the second copy is refused", () => {
    const { client, dropped } = play();
    open(board(0));
    client.sendMove(MOVE);
    socket().emitMessage(board(1, [PLAYED], "finished"));
    socket().emitMessage(refused(0, "Game has already finished"));
    expect(dropped).toEqual([]);
  });

  it("drops a move when the game went on without it, and takes the next one", () => {
    const { client, kept, dropped } = play();
    open(board(4, ["a", "b"]));
    socket().emitClose();
    client.sendMove(MOVE);
    runNextTimeout();
    // A takeback: the same player moves, in another position.
    open(board(6, []));
    expect(sentMoves()).toEqual([]);
    expect(dropped).toEqual([null]);
    expect(kept.at(-1)).toBeNull();
    client.sendMove(MOVE);
    expect(sentMoves()).toEqual([6]);
  });

  it("drops a refused move with the server's words, but not for an old refusal", () => {
    const { client, dropped } = play();
    open(board(5, ["a"]));
    client.sendMove(MOVE);
    socket().emitMessage(refused(3));
    expect(dropped).toEqual([]);
    socket().emitMessage(board(5, ["a"]));
    socket().emitMessage(refused(5, "Illegal wall"));
    expect(dropped).toEqual(["Illegal wall"]);
  });

  it("leaves a connection that gives no sign of life, and waits longer each time", () => {
    const { client } = play();
    open(board(0));
    client.sendMove(MOVE);
    const waits: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      // A chat line proves nothing about the way to the server.
      socket().emitMessage(JSON.stringify({ type: "welcome", socketId: "s" }));
      const count = FakeSocket.instances.length;
      waits.push(runNextTimeout());
      expect(FakeSocket.instances).toHaveLength(count + 1);
      open(board(0));
      expect(sentMoves()).toEqual([0]);
    }
    expect(waits).toEqual([5000, 10000, 20000, 30000, 30000]);
  });

  it("stays on a connection that answers the ping after the move", () => {
    const { client } = play();
    open(board(0));
    client.sendMove(MOVE);
    socket().emitMessage(PONG);
    runNextTimeout();
    expect(FakeSocket.instances).toHaveLength(1);
    // The next ping has no answer: the connection died in the meantime.
    runNextTimeout();
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it("does not take the pong of an older ping for the answer", () => {
    const { client } = play();
    open(board(0));
    client.sendMove(MOVE);
    socket().emitMessage(board(1, [PLAYED]));
    // The pong of the first move's ping is still on its way.
    client.sendMove(MOVE);
    socket().emitMessage(PONG);
    runNextTimeout();
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it("leaves a new connection that opens and brings no board", () => {
    const { client } = play();
    open(board(0));
    socket().emitClose();
    client.sendMove(MOVE);
    runNextTimeout();
    open();
    expect(runNextTimeout()).toBe(5000);
    expect(FakeSocket.instances).toHaveLength(3);
  });

  it("tries at once when the network is back", () => {
    play();
    open(board(0));
    socket().emitClose();
    pageEvents.online.forEach((listener) => listener());
    expect(FakeSocket.instances).toHaveLength(2);
    expect(pendingTimeouts).toHaveLength(0);
  });

  it("ends a kept move when the game or the seat is gone", () => {
    for (const code of [
      GAME_SOCKET_GONE_CLOSE_CODE,
      SEAT_MOVED_CLOSE_CODE,
      UPDATE_NEEDED_CLOSE_CODE,
    ]) {
      const { client, kept, dropped } = play();
      open(board(0));
      client.sendMove(MOVE);
      socket().emitClose(code);
      expect(kept.at(-1)).toBeNull();
      expect(dropped).toEqual([]);
      expect(pendingTimeouts).toHaveLength(0);
    }
  });

  it("sends as before to a server that names no position", () => {
    const { client, kept } = play();
    open(board(undefined));
    client.sendMove(MOVE);
    expect(sentMoves()).toEqual([undefined]);
    expect(kept).toEqual([]);
  });
});
