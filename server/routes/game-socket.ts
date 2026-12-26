import { logDetail, logLine } from "../log-line";
import type { Hono, MiddlewareHandler, Context } from "hono";
import { createBunWebSocket } from "hono/bun";
import { createWsOriginCheck } from "../ws-origin";
import type { WSContext, WSMessageEvent } from "hono/ws";
import {
  applyPlayerMove,
  OtherPositionError,
  getSerializedState,
  getSession,
  getSessionSnapshot,
  recordSocketConnect,
  reconcileAuthenticatedSeat,
  resolveSessionForSocketToken,
  resignGame,
  updateConnectionState,
  listMatchmakingGames,
  listLiveGames,
  getLiveGameSummary,
  incrementSpectatorCount,
  decrementSpectatorCount,
  giveTime,
  acceptDraw,
  offerDraw,
  rejectDraw,
  offerTakeback,
  acceptTakeback,
  rejectTakeback,
  acceptRematch,
  offerRematch,
  rejectRematch,
  type RematchSessionResult,
  processRatingUpdate,
  type SessionPlayer,
  type GameSession,
  assignSpectatorGuestName,
  releaseSpectatorGuestName,
  registerTimeoutCallback,
  registerSeatRotatedCallback,
} from "../games/store";
import {
  NEW_GAMES_PAUSED_MESSAGE,
  NewGamesPausedError,
  readDrainState,
} from "../games/drain";
import { moderateMessage } from "../chat/moderation";
import { canSendMessage, clearRateLimitEntry } from "../chat/rate-limiter";
import { persistCompletedGame } from "../games/persistence";
import { recordBotMoveRefusal } from "../games/bot-move-refusals";
import { isAppOrigin } from "../app-origins";
import { whoIsOnSocket, type Env as UserEnv } from "../who-is";
import { getDisplayNameForAuthUser } from "../db/user-helpers";
import { errorTextForClient, isDatabaseError } from "../db/database-error";
import { persistThenBroadcastFinish } from "../games/finish-sequence";
import { addLobbyConnection, removeLobbyConnection } from "./games";
import type { PlayerId } from "../../shared/domain/game-types";
import type { GameState } from "../../shared/domain/game-state";
import { openingMoveHoldSeconds } from "../../shared/domain/walks";
import type {
  InboundClientMessage,
  ServerMessage,
  InboundActionRequestMessage,
  ChatChannel,
  ChatErrorCode,
} from "../../shared/contracts/websocket-messages";
import {
  clientMessageSchema,
  GAME_SOCKET_GONE_CLOSE_CODE,
  SEAT_MOVED_CLOSE_CODE,
} from "../../shared/contracts/websocket-messages";
import { giveTimePayloadSchema } from "../../shared/contracts/controller-actions";
import type {
  ActionNackCode,
  RematchDecision,
} from "../../shared/contracts/controller-actions";
import {
  startBgsSession,
  endBgsSession,
  cancelBgsSearch,
  requestEvaluation,
  applyBgsMove,
  notifyBotGameEnded,
  startFailureReason,
} from "./custom-bot-socket";
import { notifyEvalBarMove, handleEvalBarGameEnd } from "./eval-socket";
import { addActiveGame, isBotClientInGrace } from "../games/custom-bot-store";
import {
  getBgs,
  getLatestHistoryEntry,
  markBgsResetting,
  clearBgsResetting,
  getResetPromise,
  type BgsHistoryEntry,
  type BgsPurpose,
} from "../games/bgs-store";
import type { BgsConfig } from "../../shared/contracts/custom-bot-protocol";
import {
  moveToStandardNotation,
  moveFromStandardNotation,
} from "../../shared/domain/standard-notation";

const { upgradeWebSocket, websocket } = createBunWebSocket();

interface SessionSocket {
  ctx: WSContext;
  sessionId: string;
  socketToken: string | null; // null for spectators
  role: "host" | "joiner" | "spectator";
  id: string; // Unique identifier for this socket connection
  /**
   * A logged-in spectator's account display name; see `GameSocketMeta`.
   * Display only - never an authorization input.
   */
  authDisplayName?: string;
}

let nextSocketId = 0;
const generateSocketId = (): string => {
  nextSocketId += 1;
  return `socket-${nextSocketId}-${Date.now()}`;
};

/**
 * Get the current playerId for a socket from the session.
 * This is dynamic because playerIds can swap after a rematch.
 * Returns null for spectators.
 */
const getSocketPlayerId = (socket: SessionSocket): PlayerId | null => {
  if (socket.role === "spectator") return null;
  const session = getSession(socket.sessionId);
  return socket.role === "host"
    ? session.players.host.playerId
    : session.players.joiner.playerId;
};

/**
 * The one place a game's engine sessions end: each bot seat's session and the
 * shared eval bar session. Every way a game ends calls it - each finish (move,
 * resign, draw, timeout and the idle and abandonment timers, a bot's forced
 * resignation), a host abort, and the release of an ended session from
 * memory. A session already ended is skipped, so a second call is harmless.
 */
export const endGameEngineSessions = (sessionId: string): void => {
  const session = getSession(sessionId);
  const { host, joiner } = session.players;

  if (host.botCompositeId) {
    void notifyBotGameEnded(host.botCompositeId, sessionId);
  }
  if (joiner.botCompositeId) {
    void notifyBotGameEnded(joiner.botCompositeId, sessionId);
  }
  void handleEvalBarGameEnd(sessionId);
};

// ============================================================================
// V3 Bot Game Session (BGS) Management
// ============================================================================

/**
 * The pool purpose of a bot seat's session: the game's requester decides whose
 * share an official bot game counts against. setBotCompositeId requires the
 * requester, so a bot seat without one is a bug. Callers ask inside their
 * start-failure path, so it ends as a logged failed start, like any other.
 */
const gamePurpose = (
  session: GameSession,
  botCompositeId: string,
): BgsPurpose => {
  const { host, joiner } = session.players;
  const seat = host.botCompositeId === botCompositeId ? host : joiner;
  if (seat.botRequester === undefined) {
    throw new Error(`Bot seat of game ${session.id} has no requester`);
  }
  return { kind: "game", requester: seat.botRequester };
};

/**
 * Build BgsConfig from a game session.
 * Extracts variant, board dimensions, and initial state.
 */
const buildBgsConfig = (session: GameSession): BgsConfig => {
  return {
    variant: session.config.variant,
    boardWidth: session.config.boardWidth,
    boardHeight: session.config.boardHeight,
    initialState: session.config.variantConfig,
  };
};

/**
 * Get the initial evaluation for a bot game session.
 * Called after BGS is started to get the first position evaluation.
 */
const getInitialEvaluation = async (
  botCompositeId: string,
  bgsId: string,
): Promise<BgsHistoryEntry | null> => {
  try {
    const response = await requestEvaluation(botCompositeId, bgsId, 0);
    return {
      ply: response.ply,
      evaluation: response.evaluation,
      bestMove: response.bestMove,
    };
  } catch (error) {
    console.error("[ws] failed to get initial evaluation", {
      error: error instanceof Error ? error.message : error,
      bgsId,
      botCompositeId,
      bgsStatus: getBgs(bgsId)?.status,
    });
    return null;
  }
};

/**
 * Apply a move to the BGS and get the new evaluation.
 * This is the core V3 flow: apply_move + evaluate_position.
 */
const applyMoveAndEvaluate = async (
  botCompositeId: string,
  bgsId: string,
  currentPly: number,
  moveNotation: string,
): Promise<BgsHistoryEntry | null> => {
  try {
    // Apply the move
    await applyBgsMove(botCompositeId, bgsId, currentPly, moveNotation);

    // Get evaluation for the new position
    const newPly = currentPly + 1;
    const response = await requestEvaluation(botCompositeId, bgsId, newPly);
    return {
      ply: response.ply,
      evaluation: response.evaluation,
      bestMove: response.bestMove,
    };
  } catch (error) {
    console.error("[ws] failed to apply move and evaluate", {
      error,
      bgsId,
      botCompositeId,
      currentPly,
      moveNotation,
    });
    return null;
  }
};

/**
 * Handle bot resignation on BGS failure.
 * Called when BGS operations fail - server resigns on behalf of bot.
 */
const resignBotOnFailure = async (
  session: GameSession,
  botPlayerId: PlayerId,
  /**
   * Which failure forfeited the game, recorded on the game so it outlives the
   * logs. Fly keeps no historical logs, so before this the cause of a bot
   * resignation was unrecoverable minutes after it happened. Keep these short
   * and distinct - they are read as a group-by.
   */
  cause: string,
): Promise<void> => {
  if (session.gameState.status !== "playing") return;

  // Quiet-bail during the disconnect grace period: BGS operations are
  // expected to fail while the bot client's websocket is down. The reattach
  // resync heals the game; if grace expires, the expiry teardown resigns it.
  const botPlayer =
    session.players.host.playerId === botPlayerId
      ? session.players.host
      : session.players.joiner;
  if (
    botPlayer.botCompositeId &&
    isBotClientInGrace(botPlayer.botCompositeId)
  ) {
    console.info("[ws] skipping bot resignation — client in disconnect grace", {
      gameId: session.id,
      botPlayerId,
      botCompositeId: botPlayer.botCompositeId,
    });
    return;
  }

  const newState = resignGame({
    id: session.id,
    playerId: botPlayerId,
    timestamp: Date.now(),
    cause: "bot-forfeit",
  });

  console.info("[ws] bot resigned due to BGS failure", {
    gameId: session.id,
    botPlayerId,
    cause,
  });

  // Process rating update if game ended
  if (newState.status === "finished") {
    await processRatingUpdate(session.id);
    try {
      await persistCompletedGame(getSession(session.id), cause);
    } catch (error) {
      console.error("[persistence] failed after bot resignation", {
        error,
        sessionId: session.id,
      });
    }
    broadcastLiveGamesRemove(session.id);
    // Release the engine session, exactly like every other finish path. A
    // forced resignation used to skip this, so each one leaked a session on
    // the engine (capped at 256 per process) — the production bot log shows
    // them as a "Starting game session" with no matching end.
    endGameEngineSessions(session.id);
  }

  broadcast(session.id, {
    type: "state",
    state: getSerializedState(session.id),
  });
  sendMatchStatus(session.id);
};

/**
 * The start position is on the player's board: if the bot opens, its move
 * waits until the board has shown the opening walks to their end. The engine
 * searches meanwhile; only the move is held (executeBotTurnV3).
 *
 * Called when a player connects and when a takeback is accepted. Only the
 * first call at a start position counts, so a reconnect during the wait does
 * not start it again. A rematch's engine can answer before the player
 * connects: the move is then held until the connect starts the walks.
 */
const startOpeningWalks = (sessionId: string): void => {
  const session = getSession(sessionId);
  const { gameState } = session;
  if (session.openingWalks !== undefined || gameState.moveCount !== 0) return;
  const mover = [session.players.host, session.players.joiner].find(
    (player) => player.playerId === gameState.turn,
  );
  if (!mover?.botCompositeId) return;

  session.openingWalks = "playing";
  setTimeout(
    () => {
      session.openingWalks = "over";
      // A rebuild under way plays the bot's turn itself when it ends.
      if (getResetPromise(sessionId)) return;
      void executeBotTurnV3(sessionId);
    },
    openingMoveHoldSeconds(gameState) * 1000,
  );
};

/**
 * V3: Execute bot's turn using BGS history.
 * The best move is already computed in the BGS history from the previous evaluation.
 * This function: 1) Gets best move from history, 2) Applies it to game, 3) Updates BGS.
 */
const executeBotTurnV3 = async (sessionId: string): Promise<void> => {
  const session = getSession(sessionId);
  // A host abort leaves the game state "playing".
  if (session.gameState.status !== "playing" || session.cancelled) return;

  const activeTurn = session.gameState.turn;

  // Find which player is active
  const isHostActive = session.players.host.playerId === activeTurn;
  const activePlayer = isHostActive
    ? session.players.host
    : session.players.joiner;

  // Only proceed if active player is a bot
  if (!activePlayer.botCompositeId) return;

  // The bot client is away: the engine could not follow the move, and the
  // player would not be shown it. The reattach rebuild plays this turn.
  if (isBotClientInGrace(activePlayer.botCompositeId)) return;

  // The opening move waits for the opening walks; startOpeningWalks calls
  // again when they are over.
  if (session.gameState.moveCount === 0 && session.openingWalks !== "over") {
    return;
  }

  const bgsId = sessionId;
  const bgs = getBgs(bgsId);

  if (!bgs) {
    console.error("[ws] BGS not found for bot turn", {
      sessionId,
      botCompositeId: activePlayer.botCompositeId,
    });
    await resignBotOnFailure(
      session,
      activePlayer.playerId,
      "bgs-missing-on-bot-turn",
    );
    return;
  }

  // Sync guard: only play when the BGS has seen every move in the game
  // history. A turn-based check alone races: a human move can be applied to
  // the game state while the BGS is still initializing (or catching up), and
  // playing the stale "best move" here would desync the engine from the game.
  // Whoever drives the catch-up (the human-move handler, the takeback replay)
  // re-triggers the bot turn once the BGS is in sync, so returning is safe.
  if (bgs.currentPly !== session.gameState.history.length) {
    console.info("[ws] bot turn skipped — BGS not in sync with game history", {
      sessionId,
      bgsPly: bgs.currentPly,
      gameHistoryLength: session.gameState.history.length,
    });
    return;
  }

  // Get the best move from BGS history (already computed from previous evaluation)
  const latestEntry = getLatestHistoryEntry(bgsId);
  if (!latestEntry) {
    console.error("[ws] No history entry for bot turn", {
      sessionId,
      bgsId,
      currentPly: bgs.currentPly,
    });
    await resignBotOnFailure(
      session,
      activePlayer.playerId,
      "no-history-entry-for-bot-turn",
    );
    return;
  }

  const bestMoveNotation = latestEntry.bestMove;
  const totalRows = session.config.boardHeight;

  // Parse the move and apply to game state. Both steps refuse a move by
  // throwing, and nothing above us catches it (every caller is `void`), so a
  // refused bot move used to vanish as an unhandled rejection. Record it.
  // Whether a refused move should also end the game is a separate product
  // question; the turn is left unplayed, as it was before.
  let newState: GameState;
  try {
    const move = moveFromStandardNotation(bestMoveNotation, totalRows);
    newState = applyPlayerMove({
      id: sessionId,
      playerId: activePlayer.playerId,
      move,
      timestamp: Date.now(),
    });
  } catch (error) {
    // Not awaited: inside a rebuild pass the write would hold up the reset
    // promise that the move handler waits on, for a turn left unplayed anyway.
    void recordBotMoveRefusal({
      gameId: sessionId,
      botCompositeId: activePlayer.botCompositeId,
      ply: bgs.currentPly,
      wireMove: bestMoveNotation,
      reason: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  logLine("[ws] bot move applied", {
    sessionId,
    playerId: activePlayer.playerId,
    move: bestMoveNotation,
    ply: bgs.currentPly,
  });

  // Handle game end. The finished state is broadcast only AFTER the game has
  // been persisted, matching every other finish path: puzzle completion is
  // derived from the stored game, so a client must not be able to ask what it
  // has solved before the row exists (S-G3).
  if (newState.status === "finished") {
    await processRatingUpdate(sessionId);
    await persistThenBroadcastFinish({
      persist: () => persistCompletedGame(getSession(sessionId)),
      broadcast: () =>
        broadcast(sessionId, {
          type: "state",
          state: getSerializedState(sessionId),
        }),
      onPersistError: (error) =>
        console.error("[persistence] failed after bot move", {
          error,
          sessionId,
        }),
    });
    broadcastLiveGamesRemove(sessionId);
    endGameEngineSessions(sessionId);
    sendMatchStatus(sessionId);
    return;
  }

  // Game continues - update BGS BEFORE broadcasting to human, so that it is
  // synchronized before the human can make their next move.
  broadcastLiveGamesUpsert(sessionId);

  // Apply move to BGS and get new evaluation
  const evalResult = await applyMoveAndEvaluate(
    activePlayer.botCompositeId,
    bgsId,
    bgs.currentPly,
    bestMoveNotation,
  );

  // Show the player the move, also when the engine could not follow it: the
  // move is in the game, and a reattach rebuild replays it without a word. A
  // game that ended meanwhile is shown by its own finish path, once stored.
  if (getSession(sessionId).gameState.status === "playing") {
    broadcast(sessionId, {
      type: "state",
      state: getSerializedState(sessionId),
    });
  }

  if (!evalResult) {
    // If the BGS was deleted or replaced (e.g., a takeback arrived mid-turn),
    // the failure is expected — the takeback handler owns the BGS now.
    const currentBgs = getBgs(bgsId);
    if (
      !currentBgs ||
      currentBgs.status === "initializing" ||
      getResetPromise(bgsId)
    ) {
      console.info(
        "[ws] BGS operation failed but BGS is resetting/gone (takeback?)",
        { sessionId, bgsExists: !!currentBgs },
      );
      return;
    }
    console.error("[ws] failed to update BGS after bot move", {
      sessionId,
      botCompositeId: activePlayer.botCompositeId,
    });
    await resignBotOnFailure(
      session,
      activePlayer.playerId,
      "bgs-update-failed-after-bot-move",
    );
    return;
  }

  // If it's still the bot's turn (shouldn't happen in normal flow), recurse
  // This handles edge cases like "pass" moves
  const updatedSession = getSession(sessionId);
  if (
    updatedSession.gameState.status === "playing" &&
    updatedSession.gameState.turn === activePlayer.playerId
  ) {
    // Schedule next bot move asynchronously to avoid stack overflow
    setImmediate(() => {
      void executeBotTurnV3(sessionId);
    });
  }
};

/**
 * Why a BGS rebuild was asked for. One value per mechanism rather than one per
 * call site: the diagnostic question is which MECHANISM was in play, and the
 * three takeback entry points (offer, accept, and the requestTakeback action
 * frame) are one mechanism seen from three frames. "connect" is a new game's
 * first build, with no history yet; "rematch" is a rematch's first build. Kept
 * short and distinct - these are read as a group-by.
 */
export type ResyncTrigger =
  | "takeback"
  | "reattach"
  | "lead-in"
  | "connect"
  | "rematch";

/**
 * The one rebuild running for each game. A request that arrives while one runs
 * is folded into it: the owner finishes (or abandons) its current pass and
 * runs one more from the history as it is THEN.
 */
interface RebuildOwner {
  /** The trigger of the newest request that the running pass does not cover. */
  pending: ResyncTrigger | null;
  done: Promise<void>;
}
const rebuildOwners = new Map<string, RebuildOwner>();

/**
 * V3: Rebuild a bot game session to match the game's current history: end the
 * BGS, start a fresh one from the authored config, replay the history, and
 * play the bot's turn if it is due.
 *
 * Used when a takeback is accepted in a bot game, by the bot-client reattach
 * path to heal every active game after a connection drop (the rebuild is
 * idempotent against whatever state the client lost or kept), and to build
 * every new game's first session when its player connects: with the history a
 * puzzle's lead-in gives it before any BGS exists, or with none ("connect"),
 * and when a rematch starts ("rematch").
 *
 * ONE OWNER PER GAME. Rebuilds used to run concurrently, each starting with its
 * own End and superseding the others by a generation token. But a superseded
 * rebuild parked inside endBgsSession could not see the token: when its wait
 * ended it still sent End, and ended the session the newest rebuild had just
 * built. Production game iiUTHvbs (2026-10-31): twenty takebacks in six
 * seconds, the last rebuild completed, the game went on, and 10 s later (the
 * request timeout) a stale rebuild's End deleted the live BGS; the next human
 * move found none and the bot was forfeited as bgs-unavailable-after-wait.
 * Now only the owner ever sends a rebuild's requests, so a stale End cannot
 * exist, and a burst of requests costs at most the request in flight plus one
 * more pass.
 *
 * The returned promise settles when the owner has finished every pass,
 * including any pass a later request added.
 */
export const resyncBgsFromHistory = (
  sessionId: string,
  botCompositeId: string,
  /**
   * WHICH CALLER ASKED FOR THIS REBUILD, recorded on any forfeit it causes.
   *
   * Required, with no default, on purpose. This function has seven callers and
   * only three are takebacks, but every failure inside it used to record
   * "...-after-takeback" - a literal, not a measurement. Board task e6c86b8b
   * found seven production forfeits carrying that string with no way to tell a
   * takeback from a bot-client reattach or a puzzle lead-in rebuild. A default
   * would quietly recreate exactly that: the caller that forgot to say would be
   * the one nobody could diagnose.
   */
  trigger: ResyncTrigger,
): Promise<void> => {
  // A takeback can put the start position back on the board.
  if (trigger === "takeback") startOpeningWalks(sessionId);

  const running = rebuildOwners.get(sessionId);
  if (running) {
    running.pending = trigger;
    // The running pass is now stale. If it waits on a search, stop it waiting,
    // as the newer rebuild's End did when rebuilds ran side by side.
    cancelBgsSearch(sessionId);
    console.info("[ws] BGS rebuild request folded into the running rebuild", {
      sessionId,
      trigger,
    });
    return running.done;
  }

  const bgsId = sessionId;
  // Mark as resetting ONCE, for every pass. This promise lives outside the BGS
  // object (in a standalone map) so it survives the BGS delete+recreate cycle;
  // the move handler waits on it and wakes only when the last pass is done.
  const resetGeneration = markBgsResetting(bgsId);
  const owner: RebuildOwner = { pending: null, done: Promise.resolve() };
  rebuildOwners.set(sessionId, owner);
  owner.done = (async () => {
    try {
      let next: ResyncTrigger | null = trigger;
      while (next !== null) {
        const passTrigger: ResyncTrigger = next;
        owner.pending = null;
        if (getSession(sessionId).gameState.status !== "playing") return;
        await rebuildPass(
          sessionId,
          botCompositeId,
          passTrigger,
          () => owner.pending !== null,
        );
        next = owner.pending;
      }
    } finally {
      rebuildOwners.delete(sessionId);
      clearBgsResetting(bgsId, resetGeneration);
    }
  })();
  return owner.done;
};

/**
 * One pass of resyncBgsFromHistory. Only the game's rebuild owner calls it.
 *
 * `superseded` turns true when a newer request arrives. The pass then stops at
 * its next check and the owner runs another pass. Every await below can also
 * fail BECAUSE of that request (endBgsSession cancels an in-flight request), so
 * the failure branches must ask it before resigning the bot.
 */
const rebuildPass = async (
  sessionId: string,
  botCompositeId: string,
  trigger: ResyncTrigger,
  superseded: () => boolean,
): Promise<void> => {
  const bgsId = sessionId;

  // Snapshot the history BEFORE any async operations. The human's move handler
  // can apply moves to game state concurrently (it only blocks the BGS update
  // on the reset promise, not the game state update). We must replay from a
  // frozen snapshot, not the live history — otherwise moves played during the
  // reset get replayed AND re-applied by the move handler (double-apply bug).
  const sessionAtTakeback = getSession(sessionId);
  const replaySnapshot = [...sessionAtTakeback.gameState.history];
  const historyLengthAtTakeback = replaySnapshot.length;
  const totalRows = sessionAtTakeback.config.boardHeight;

  // End the current BGS
  try {
    await endBgsSession(botCompositeId, bgsId);
  } catch (error) {
    console.error("[ws] failed to end BGS for takeback", {
      error,
      sessionId,
    });
    // Continue anyway - we need to start fresh
  }

  // Bail if a newer reset has superseded this one
  if (superseded()) {
    console.info("[ws] takeback reset superseded by newer reset", {
      sessionId,
    });
    return;
  }

  // Get the current session state (for bot player info and config)
  const session = getSession(sessionId);

  // Find the bot player
  const botPlayer = session.players.host.botCompositeId
    ? session.players.host
    : session.players.joiner;

  if (!botPlayer.botCompositeId) return;

  // Start a new BGS with the same ID
  const config = buildBgsConfig(session);
  try {
    await startBgsSession(
      botCompositeId,
      bgsId,
      sessionId,
      config,
      gamePurpose(session, botCompositeId),
    );
  } catch (error) {
    if (superseded()) {
      console.info("[ws] takeback BGS start cancelled by newer reset", {
        sessionId,
      });
      return;
    }
    const reason = startFailureReason(error);
    console.error("[ws] failed to restart BGS during resync", {
      error,
      sessionId,
      trigger,
      reason,
    });
    await resignBotOnFailure(
      session,
      botPlayer.playerId,
      `bgs-restart-failed:${trigger}:${reason}`,
    );
    return;
  }

  // Bail if a newer reset has superseded this one
  if (superseded()) {
    console.info("[ws] takeback reset superseded after BGS start", {
      sessionId,
    });
    return;
  }

  // Get initial evaluation
  const initialEval = await getInitialEvaluation(botCompositeId, bgsId);
  if (!initialEval) {
    if (superseded()) {
      console.info("[ws] takeback initial eval cancelled by newer reset", {
        sessionId,
      });
      return;
    }
    console.error("[ws] failed to get initial eval during resync", {
      sessionId,
      trigger,
    });
    await resignBotOnFailure(
      session,
      botPlayer.playerId,
      `bgs-initial-eval-failed:${trigger}`,
    );
    return;
  }

  // Replay moves from the SNAPSHOT (not the live history).
  // This prevents moves played during the reset from being included in
  // the replay — those will be handled by their own move handlers.
  for (let i = 0; i < replaySnapshot.length; i++) {
    // Check for superseding reset before each expensive async operation
    if (superseded()) {
      console.info("[ws] takeback reset superseded during replay", {
        sessionId,
        replayedSoFar: i,
      });
      return;
    }

    const historyEntry = replaySnapshot[i];
    const moveNotation = moveToStandardNotation(historyEntry.move, totalRows);
    const evalResult = await applyMoveAndEvaluate(
      botCompositeId,
      bgsId,
      i,
      moveNotation,
    );
    if (!evalResult) {
      // The supersede check at the top of the loop cannot catch this: a
      // newer reset cancels the request while we are parked on the await
      // above, so control never reaches it. Production game Cb4nYTIS
      // (2026-07-30) resigned a bot mid-game exactly this way, after three
      // takebacks in twelve seconds.
      if (superseded()) {
        console.info("[ws] takeback replay cancelled by newer reset", {
          sessionId,
          moveIndex: i,
        });
        return;
      }
      console.error("[ws] failed to replay move during resync", {
        sessionId,
        moveIndex: i,
        trigger,
      });
      await resignBotOnFailure(
        session,
        botPlayer.playerId,
        `bgs-move-replay-failed:${trigger}`,
      );
      return;
    }
  }

  console.info("[ws] BGS takeback reset complete", {
    sessionId,
    movesReplayed: replaySnapshot.length,
  });

  // Check if the human played a move while the reset was in progress.
  // Compare against the snapshot taken BEFORE async operations — this
  // correctly detects moves played at any point during the reset.
  const currentSession = getSession(sessionId);
  const gameAdvancedDuringReset =
    currentSession.gameState.history.length > historyLengthAtTakeback;

  if (
    !gameAdvancedDuringReset &&
    currentSession.gameState.status === "playing" &&
    currentSession.gameState.turn === botPlayer.playerId
  ) {
    // No new moves during reset, and it's the bot's turn — play it.
    // Await so the reset promise stays pending until the bot's turn
    // completes, preventing the move handler from racing with BGS updates.
    await executeBotTurnV3(sessionId);
  }
};

/**
 * Register a new rematch's bot game and build its first session.
 *
 * The build goes through the history rebuild, as a new game's first build on
 * connect does (task 3e7ca1b7), so a bot-client reattach during the rematch's
 * first start folds into it. A separate first start was cancelled by the
 * reattach's rebuild and then forfeited the rematch as a failed start (task
 * 9f6f3517). The rebuild plays the bot's first turn if it is due and resigns
 * the bot on a real failure.
 */
const registerRematchBotGamesV3 = async (
  session: RematchSessionResult["newSession"],
): Promise<void> => {
  if (session.gameState.status !== "playing") return;

  const { host, joiner } = session.players;

  // Find which player is the bot (if any)
  const botPlayer = host.botCompositeId
    ? host
    : joiner.botCompositeId
      ? joiner
      : null;

  if (!botPlayer?.botCompositeId) return;

  // The session exists or a rebuild already builds it (an "already-started"
  // accept after the first one, or the player's connect).
  if (getBgs(session.id) || getResetPromise(session.id)) return;

  const opponent = botPlayer === host ? joiner : host;

  // Track active bot game
  addActiveGame(
    botPlayer.botCompositeId,
    session.id,
    botPlayer.playerId,
    opponent.displayName,
  );

  logLine("[ws] initializing BGS for rematch", {
    gameId: session.id,
    botCompositeId: botPlayer.botCompositeId,
  });
  await resyncBgsFromHistory(session.id, botPlayer.botCompositeId, "rematch");
};

/**
 * V3: Initialize BGS when a player connects to a bot game.
 * This is called on WebSocket connection to ensure BGS is ready.
 */
const initializeBotGameOnStart = async (sessionId: string): Promise<void> => {
  const session = getSession(sessionId);

  // Only initialize for games that are ready or just started
  if (session.status !== "ready" && session.status !== "in-progress") {
    return;
  }

  const { host, joiner } = session.players;

  // Find the bot player (if any)
  const botPlayer = host.botCompositeId
    ? host
    : joiner.botCompositeId
      ? joiner
      : null;

  if (!botPlayer?.botCompositeId) {
    return; // Not a bot game
  }

  // A rebuild already owns this game's session (a second connect while the
  // first start runs, or a reattach): it plays the bot's turn if one is due.
  if (getResetPromise(sessionId)) return;

  // Check if BGS already exists (e.g., rematch flow already created it, or reconnect)
  const existingBgs = getBgs(sessionId);
  if (existingBgs) {
    // Only trigger bot turn if BGS is fully idle — no pending request and no
    // reset in progress.
    if (
      session.gameState.status === "playing" &&
      session.gameState.turn === botPlayer.playerId &&
      existingBgs.status === "ready" &&
      !existingBgs.pendingRequest &&
      !getResetPromise(sessionId)
    ) {
      void executeBotTurnV3(sessionId);
    }
    return;
  }

  // Build the session through the history rebuild, also for a game with no
  // history yet. The rebuild is the one owner of a game's session build: a
  // newer request (a bot-client reattach, a takeback) folds into it and the
  // stale pass stands down quietly, where a separate first start used to be
  // cancelled by the reattach's rebuild and then forfeit the game as a failed
  // start (game VxSFNGyI, 2026-12-01). It starts the session, gets the first
  // evaluation, replays the history (S-P1: a puzzle's scripted lead-in is
  // already in it), plays the bot's turn if one is due, and resigns the bot
  // on a real failure.
  logLine("[ws] initializing BGS on player connect", {
    sessionId,
    botCompositeId: botPlayer.botCompositeId,
    historyLength: session.gameState.history.length,
  });
  await resyncBgsFromHistory(
    sessionId,
    botPlayer.botCompositeId,
    session.gameState.history.length > 0 ? "lead-in" : "connect",
  );
};

const ensureAuthorizedPlayer = (
  socket: SessionSocket,
  action: string,
): PlayerId | null => {
  if (socket.role === "spectator" || socket.socketToken === null) {
    socket.ctx.send(
      JSON.stringify({
        type: "error",
        message: "Only active players can perform that action.",
      }),
    );
    console.warn("[ws] blocked spectator action", {
      sessionId: socket.sessionId,
      action,
    });
    return null;
  }

  const session = getSession(socket.sessionId);
  const expectedToken =
    socket.role === "host"
      ? session.players.host.socketToken
      : session.players.joiner.socketToken;

  if (expectedToken !== socket.socketToken) {
    socket.ctx.send(
      JSON.stringify({
        type: "error",
        message: "This connection is no longer authorized for the game.",
      }),
    );
    console.warn("[ws] blocked stale token action", {
      sessionId: socket.sessionId,
      action,
      role: socket.role,
    });
    return null;
  }

  return getSocketPlayerId(socket);
};

const sessionSockets = new Map<string, Set<SessionSocket>>();
export const hasGameConnections = (id: string): boolean =>
  (sessionSockets.get(id)?.size ?? 0) > 0;
const contextEntryMap = new WeakMap<WSContext, SessionSocket>();
const rawSocketMap = new WeakMap<object, SessionSocket>();

const mapSocketContext = (ctx: WSContext, entry: SessionSocket) => {
  contextEntryMap.set(ctx, entry);
  if (ctx.raw && typeof ctx.raw === "object") {
    rawSocketMap.set(ctx.raw, entry);
  }
};

const getEntryForContext = (ctx: WSContext): SessionSocket | undefined => {
  const direct = contextEntryMap.get(ctx);
  if (direct) return direct;
  if (ctx.raw && typeof ctx.raw === "object") {
    return rawSocketMap.get(ctx.raw);
  }
  return undefined;
};

const addSocket = (entry: SessionSocket) => {
  const sockets =
    sessionSockets.get(entry.sessionId) ?? new Set<SessionSocket>();
  sockets.add(entry);
  sessionSockets.set(entry.sessionId, sockets);
  mapSocketContext(entry.ctx, entry);
};

const removeSocket = (entry: SessionSocket) => {
  const sockets = sessionSockets.get(entry.sessionId);
  if (sockets) {
    sockets.delete(entry);
    if (sockets.size === 0) {
      sessionSockets.delete(entry.sessionId);
    }
  }
  contextEntryMap.delete(entry.ctx);
  if (entry.ctx.raw && typeof entry.ctx.raw === "object") {
    rawSocketMap.delete(entry.ctx.raw);
  }
};

/**
 * Whether another still-open socket holds the same seat as `entry`.
 *
 * A seat is a single `connected` boolean but can have several sockets at once:
 * the player opened a second tab, or a reconnect's new socket opened before the
 * old one's close was delivered. Treating the first close as "the player left"
 * is wrong in both cases, and it is not merely cosmetic - an unlimited game
 * arms its abandonment timer off that boolean, so a seat wrongly marked gone is
 * eventually resigned while its player is still sitting there playing.
 *
 * Exported for tests: the two-sockets-one-seat case cannot be reached through
 * the store's own API.
 */
export const seatHasOtherSocket = (
  sockets: Iterable<SessionSocket> | undefined,
  entry: SessionSocket,
): boolean => {
  if (!sockets || !entry.socketToken) return false;
  for (const other of sockets) {
    if (other !== entry && other.socketToken === entry.socketToken) {
      return true;
    }
  }
  return false;
};

export const broadcast = (sessionId: string, message: unknown) => {
  const sockets = sessionSockets.get(sessionId);
  if (!sockets) return;
  const data = JSON.stringify(message);
  sockets.forEach((entry) => {
    const rawSocket =
      entry.ctx.raw && typeof entry.ctx.raw === "object"
        ? (entry.ctx.raw as WebSocket)
        : null;
    const readyState =
      rawSocket && typeof rawSocket.readyState === "number"
        ? rawSocket.readyState
        : undefined;
    logDetail("[broadcast]", {
      sessionId,
      messageType:
        typeof message === "object" && message !== null
          ? (message as { type?: string }).type
          : undefined,
      role: entry.role,
      hasWebSocket: !!rawSocket,
      readyState,
    });
    try {
      entry.ctx.send(data);
    } catch (error) {
      console.error("Failed to send websocket payload", {
        error,
        sessionId,
        role: entry.role,
      });
    }
  });
};

/**
 * Send a message to the opponent only (not to the sender or spectators).
 * Used for offers (draw, takeback, rematch) which should only go to the other player.
 */
const sendToOpponent = (
  sessionId: string,
  senderSocketToken: string,
  message: unknown,
) => {
  const sockets = sessionSockets.get(sessionId);
  if (!sockets) return;
  const data = JSON.stringify(message);
  sockets.forEach((entry) => {
    if (entry.socketToken === senderSocketToken) return; // Skip sender
    if (entry.role === "spectator") return; // Skip spectators
    try {
      entry.ctx.send(data);
    } catch (error) {
      console.error("Failed to send websocket payload to opponent", {
        error,
        sessionId,
        role: entry.role,
      });
    }
  });
};

export const sendMatchStatus = (sessionId: string) => {
  broadcast(sessionId, {
    type: "match-status",
    snapshot: getSessionSnapshot(sessionId),
  });
};

export const broadcastRematchStarted = (
  sessionId: string,
  result: RematchSessionResult,
) => {
  const sockets = sessionSockets.get(sessionId);
  if (!sockets) return;

  sockets.forEach((entry) => {
    const payloadBase = {
      type: "rematch-started" as const,
      newGameId: result.newSession.id,
    };
    if (entry.role === "spectator") {
      try {
        entry.ctx.send(JSON.stringify(payloadBase));
      } catch (error) {
        console.error("Failed to send rematch-started to spectator", {
          error,
          sessionId,
        });
      }
      return;
    }
    const seat =
      entry.role === "host"
        ? result.seatCredentials.host
        : result.seatCredentials.joiner;
    try {
      entry.ctx.send(
        JSON.stringify({
          ...payloadBase,
          seat,
        }),
      );
    } catch (error) {
      console.error("Failed to send rematch-started payload", {
        error,
        sessionId,
        socketRole: entry.role,
      });
    }
  });
};

/**
 * Accepts a rematch for `playerId`, or returns null when the other seat made
 * no offer to accept (acceptRematch, board task b387a044).
 */
const ensureRematchSession = (
  sessionId: string,
  playerId: PlayerId,
): {
  kind: "started" | "already-started";
  result: RematchSessionResult;
} | null => {
  const outcome = acceptRematch({ id: sessionId, playerId });
  if (!outcome) return null;
  // V3: build the rematch's bot session and play the bot's first turn if it
  // is due; a session that exists or is being built is left alone.
  void registerRematchBotGamesV3(outcome.result.newSession);
  return outcome;
};

const NO_REMATCH_OFFER_MESSAGE = "There is no rematch offer to accept.";
const DRAW_OFFER_UNAVAILABLE_MESSAGE =
  "A draw can be offered only while the game is on.";
const REMATCH_OFFER_UNAVAILABLE_MESSAGE =
  "A rematch can be offered only after the game ends.";

// ============================================================================
// Live Games WebSocket (for /live-games page)
// ============================================================================

const liveGamesConnections = new Set<WebSocket>();

export const addLiveGamesConnection = (ws: WebSocket) => {
  liveGamesConnections.add(ws);
};

export const removeLiveGamesConnection = (ws: WebSocket) => {
  liveGamesConnections.delete(ws);
};

/**
 * Broadcast an upsert (add or update) for a live game.
 * Called when a game becomes in-progress, on each move, and when spectator count changes.
 */
export const broadcastLiveGamesUpsert = (gameId: string) => {
  const summary = getLiveGameSummary(gameId);
  if (!summary) return;
  const message = JSON.stringify({ type: "upsert", game: summary });
  liveGamesConnections.forEach((ws) => {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(message);
      }
    } catch (error) {
      console.error("Failed to broadcast live games upsert:", error);
    }
  });
};

/**
 * Broadcast removal of a game from the live list.
 * Called when a game ends (by win, resign, draw, or timeout).
 */
export const broadcastLiveGamesRemove = (gameId: string) => {
  const message = JSON.stringify({ type: "remove", gameId });
  liveGamesConnections.forEach((ws) => {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(message);
      }
    } catch (error) {
      console.error("Failed to broadcast live games remove:", error);
    }
  });
};

const sendWelcome = (entry: SessionSocket) => {
  try {
    entry.ctx.send(
      JSON.stringify({
        type: "welcome",
        socketId: entry.id,
      }),
    );
  } catch (error) {
    console.error("Failed to send welcome message", {
      error,
      sessionId: entry.sessionId,
      role: entry.role,
    });
  }
};

const sendStateOnce = (entry: SessionSocket) => {
  try {
    entry.ctx.send(
      JSON.stringify({
        type: "state",
        state: getSerializedState(entry.sessionId),
      }),
    );
  } catch (error) {
    console.error("Failed to send initial state snapshot", {
      error,
      sessionId: entry.sessionId,
      role: entry.role,
    });
  }
};

const sendMatchStatusOnce = (entry: SessionSocket) => {
  try {
    entry.ctx.send(
      JSON.stringify({
        type: "match-status",
        snapshot: getSessionSnapshot(entry.sessionId),
      }),
    );
  } catch (error) {
    console.error("Failed to send match status snapshot", {
      error,
      sessionId: entry.sessionId,
      role: entry.role,
    });
  }
};

/**
 * Every frame the game socket accepts passes through here.
 *
 * It used to be `JSON.parse(raw) as ClientMessage` - a cast, which asserts a
 * shape without checking one, so any JSON at all reached the handlers. Now the
 * schema decides, and a frame that fails it throws the same "Invalid message
 * format" the non-string branch has always thrown, so the caller's existing
 * error-frame path answers unchanged.
 */
const parseMessage = (raw: string | ArrayBuffer): InboundClientMessage => {
  if (typeof raw !== "string") {
    throw new Error("Invalid message format");
  }
  const parsed = clientMessageSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error("Invalid message format");
  }
  return parsed.data;
};

/**
 * Handle timeout when the server-side timer fires.
 * Registered as a callback with the store module.
 */
const handleTimeoutFromTimer = async (sessionId: string): Promise<void> => {
  // Process rating update
  await processRatingUpdate(sessionId);
  try {
    await persistCompletedGame(getSession(sessionId));
  } catch (error) {
    console.error("[persistence] failed after timeout", {
      error,
      sessionId,
    });
  }

  // Broadcast removal from live games list
  broadcastLiveGamesRemove(sessionId);

  // Notify any bot players that the game ended
  endGameEngineSessions(sessionId);

  // Broadcast final state and match status to all connected clients
  broadcast(sessionId, {
    type: "state",
    state: getSerializedState(sessionId),
  });
  sendMatchStatus(sessionId);
};

// Register the timeout callback so timers can trigger broadcasts
registerTimeoutCallback(handleTimeoutFromTimer);

/**
 * Close every socket of a seat that no longer holds its current socketToken
 * (the store just rotated the seat's credentials). Every role-based path -
 * offers, chat, rematch credentials - trusts a player socket's role, so a
 * socket in sessionSockets must always hold its seat's current token (board
 * task b3661f40). The entry leaves the registry now, before its close event,
 * so no send can reach it in between; its onClose then finds no entry.
 */
const revokeStaleSeatSockets = (sessionId: string, role: "host" | "joiner") => {
  const sockets = sessionSockets.get(sessionId);
  if (!sockets) return;
  const currentToken = getSession(sessionId).players[role].socketToken;
  for (const entry of [...sockets]) {
    if (entry.role !== role || entry.socketToken === currentToken) continue;
    removeSocket(entry);
    clearRateLimitEntry(entry.id);
    recordSocketConnect(sessionId, { role: "player", outcome: "closed" });
    console.info("[ws] closed a socket whose seat was opened elsewhere", {
      sessionId,
      role,
    });
    try {
      entry.ctx.close(SEAT_MOVED_CLOSE_CODE, "Seat opened elsewhere");
    } catch (error) {
      console.error("Failed to close a stale seat socket", {
        error,
        sessionId,
      });
    }
  }
};

registerSeatRotatedCallback(revokeStaleSeatSockets);

const handleMove = async (
  socket: SessionSocket,
  message: InboundClientMessage,
) => {
  if (message.type !== "submit-move") return;
  const playerId = ensureAuthorizedPlayer(socket, "submit-move");
  if (playerId === null) return;

  const session = getSession(socket.sessionId);
  const totalRows = session.config.boardHeight;

  const drawOfferFrom = session.pendingDrawFrom;
  const { positionId } = message;
  let newState: GameState;
  try {
    newState = applyPlayerMove({
      id: socket.sessionId,
      playerId,
      move: message.move,
      timestamp: Date.now(),
      positionId,
    });
  } catch (error) {
    if (positionId === undefined) throw error;
    const reason =
      error instanceof OtherPositionError
        ? null
        : errorTextForClient(error, "Move could not be applied");
    logLine("[ws] move refused", {
      sessionId: socket.sessionId,
      playerId,
      reason: reason ?? "made for another position",
    });
    sendStateOnce(socket);
    socket.ctx.send(
      JSON.stringify({
        type: "move-refused",
        positionId,
        reason,
      } satisfies ServerMessage),
    );
    return;
  }
  // The recipient played on instead of answering, which declines the offer
  // (applyActionToSession retired it). Tell both sides, as an explicit decline
  // would; once the game is over, the offer ends without a word.
  if (
    drawOfferFrom !== undefined &&
    session.pendingDrawFrom === undefined &&
    newState.status === "playing"
  ) {
    broadcast(socket.sessionId, { type: "draw-rejected", playerId });
  }
  logLine("[ws] move processed", {
    sessionId: socket.sessionId,
    playerId,
    actionCount: message.move?.actions?.length ?? 0,
  });

  // Process rating update and send match-status if game ended
  if (newState.status === "finished") {
    // The move counts, whatever fails here: the state below must go out.
    try {
      await processRatingUpdate(socket.sessionId);
    } catch (error) {
      console.error("[ratings] failed after move", {
        error,
        sessionId: socket.sessionId,
      });
    }
    try {
      await persistCompletedGame(getSession(socket.sessionId));
    } catch (error) {
      console.error("[persistence] failed after move", {
        error,
        sessionId: socket.sessionId,
      });
    }
    // Broadcast removal from live games list
    broadcastLiveGamesRemove(socket.sessionId);
    // Notify any bot players that the game ended
    endGameEngineSessions(socket.sessionId);
  } else {
    // Broadcast upsert for live games list (game became in-progress or move count updated)
    broadcastLiveGamesUpsert(socket.sessionId);
  }

  broadcast(socket.sessionId, {
    type: "state",
    state: getSerializedState(socket.sessionId),
  });

  // Only send match-status when game ends (ratings changed)
  if (newState.status === "finished") {
    sendMatchStatus(socket.sessionId);
  } else {
    // V3: If game has a bot opponent, update BGS and trigger bot's turn
    const updatedSession = getSession(socket.sessionId);
    const { host, joiner } = updatedSession.players;

    // Find the bot player (if any)
    const botPlayer = host.botCompositeId
      ? host
      : joiner.botCompositeId
        ? joiner
        : null;

    if (botPlayer?.botCompositeId) {
      const bgsId = socket.sessionId;

      // The target ply after this move is applied to the BGS. Used below
      // to detect if the takeback replay already handled this move.
      const targetHistoryLength = updatedSession.gameState.history.length;
      // This move's own history entry. A takeback can remove it while this
      // handler waits below; see the check after the wait.
      const ownEntry =
        updatedSession.gameState.history[targetHistoryLength - 1];

      // Wait for BGS to be available if it's resetting (takeback replay),
      // still initializing (game just started), or has an in-flight request
      // (e.g., initial evaluation still pending from getInitialEvaluation).
      const resetPromise = getResetPromise(bgsId);
      let bgs = getBgs(bgsId);

      if (
        resetPromise ||
        bgs?.status === "initializing" ||
        bgs?.pendingRequest
      ) {
        if (resetPromise) {
          // Takeback reset in progress — await the promise with a safety timeout.
          // The promise resolves when clearBgsResetting is called in the finally
          // block of resyncBgsFromHistory. The 60s timeout is a safety net only;
          // the promise should always resolve in normal operation.
          console.debug("[ws] move handler awaiting BGS reset", {
            sessionId: socket.sessionId,
          });
          let timeoutId: ReturnType<typeof setTimeout>;
          const timeout = new Promise<"timeout">((r) => {
            timeoutId = setTimeout(() => r("timeout"), 60_000);
          });
          const result = await Promise.race([
            resetPromise.then(() => "done" as const),
            timeout,
          ]);
          clearTimeout(timeoutId!);
          if (result === "timeout") {
            console.error("[ws] BGS reset timed out after 60s", {
              sessionId: socket.sessionId,
            });
            await resignBotOnFailure(
              updatedSession,
              botPlayer.playerId,
              "bgs-reset-timed-out",
            );
            return;
          }
        } else {
          // BGS is initializing or has a pending request (e.g., initial eval) — brief poll.
          const maxWaitMs = 10_000;
          const pollIntervalMs = 50;
          const startTime = Date.now();
          while (Date.now() - startTime < maxWaitMs) {
            await new Promise((r) => setTimeout(r, pollIntervalMs));
            bgs = getBgs(bgsId);
            if (!bgs || (bgs.status === "ready" && !bgs.pendingRequest)) break;
          }
        }
        bgs = getBgs(bgsId);

        // A takeback while we waited removed this move, so it is not ours to
        // send. The rebuild owner keeps ONE reset promise across every request
        // folded into it, so a takeback between two human moves leaves two
        // handlers waiting; both wake when it ends. Production game BHM7vc6I
        // (2026-11-02): the stale handler sent its taken-back move, and the
        // current one read that request in flight as "BGS unavailable" and
        // forfeited the bot. Only the handler whose move is still in the game
        // goes on; the bot cannot move during a rebuild, so there is one.
        const historyNow = getSession(socket.sessionId).gameState.history;
        if (historyNow[targetHistoryLength - 1] !== ownEntry) {
          console.info("[ws] move taken back while waiting for the BGS", {
            sessionId: socket.sessionId,
            targetHistoryLength,
            historyLength: historyNow.length,
          });
          return;
        }
      }

      if (
        bgs?.status === "ready" &&
        !getResetPromise(bgsId) &&
        !bgs.pendingRequest
      ) {
        // Idempotency guard: if the BGS ply is already at or past where this
        // move would land, the takeback replay already applied it. Skip to
        // avoid double-applying the same move (which causes engine rejection).
        if (bgs.currentPly >= targetHistoryLength) {
          console.info(
            "[ws] BGS already up-to-date — move was replayed during reset",
            {
              sessionId: socket.sessionId,
              bgsPly: bgs.currentPly,
              targetHistoryLength,
            },
          );
          // Still trigger bot turn if needed — the replay may not have done it
          // (e.g., game advanced during reset so the reset handler skipped it).
          if (updatedSession.gameState.turn === botPlayer.playerId) {
            void executeBotTurnV3(socket.sessionId);
          }
        } else {
          // Apply human's move to BGS
          const moveNotation = moveToStandardNotation(message.move, totalRows);
          const evalResult = await applyMoveAndEvaluate(
            botPlayer.botCompositeId,
            bgsId,
            bgs.currentPly,
            moveNotation,
          );

          if (evalResult) {
            // If it's now the bot's turn, execute it
            if (updatedSession.gameState.turn === botPlayer.playerId) {
              void executeBotTurnV3(socket.sessionId);
            }
          } else {
            // BGS update failed — check if a takeback started mid-operation.
            // If so, the failure is expected (the takeback handler cancelled our
            // pending request). Same graceful bail as executeBotTurnV3.
            const currentBgs = getBgs(bgsId);
            if (
              !currentBgs ||
              currentBgs.status === "initializing" ||
              getResetPromise(bgsId)
            ) {
              console.info(
                "[ws] BGS update failed after human move — takeback in progress",
                { sessionId: socket.sessionId, bgsExists: !!currentBgs },
              );
            } else {
              console.error("[ws] BGS update failed after human move", {
                sessionId: socket.sessionId,
                botCompositeId: botPlayer.botCompositeId,
              });
              await resignBotOnFailure(
                updatedSession,
                botPlayer.playerId,
                "bgs-update-failed-after-human-move",
              );
            }
          }
        }
      } else if (!getResetPromise(bgsId)) {
        // BGS is missing or not ready, and no reset is in progress.
        // This can happen if the BGS was deleted by a disconnect, timeout,
        // or end-session race. Resign rather than silently desyncing.
        console.error("[ws] BGS unavailable after wait — resigning bot", {
          sessionId: socket.sessionId,
          bgsExists: !!bgs,
          bgsStatus: bgs?.status,
          hasPendingRequest: !!bgs?.pendingRequest,
        });
        await resignBotOnFailure(
          updatedSession,
          botPlayer.playerId,
          "bgs-unavailable-after-wait",
        );
      }
    } else {
      // Human vs human game: notify eval bar if active
      const moveNotation = moveToStandardNotation(message.move, totalRows);
      void notifyEvalBarMove(socket.sessionId, moveNotation);
    }
  }
};

const handleResign = async (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "resign");
  if (playerId === null) return;

  const newState = resignGame({
    id: socket.sessionId,
    playerId,
    timestamp: Date.now(),
    cause: "player",
  });
  console.info("[ws] resign processed", {
    sessionId: socket.sessionId,
    playerId,
  });

  // Process rating update if game ended
  if (newState.status === "finished") {
    await processRatingUpdate(socket.sessionId);
    try {
      await persistCompletedGame(getSession(socket.sessionId));
    } catch (error) {
      console.error("[persistence] failed after resign", {
        error,
        sessionId: socket.sessionId,
      });
    }
    // Broadcast removal from live games list
    broadcastLiveGamesRemove(socket.sessionId);
    // Notify any bot players that the game ended
    endGameEngineSessions(socket.sessionId);
  }

  broadcast(socket.sessionId, {
    type: "state",
    state: getSerializedState(socket.sessionId),
  });
  sendMatchStatus(socket.sessionId);
};

const handleTakebackOffer = (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "takeback-offer");
  if (playerId === null || socket.socketToken === null) return;

  const session = getSession(socket.sessionId);
  const opponentRole = socket.role === "host" ? "joiner" : "host";
  const opponent =
    opponentRole === "host" ? session.players.host : session.players.joiner;

  // V3: Takeback auto-accepted by bot
  if (opponent.botCompositeId) {
    offerTakeback({ id: socket.sessionId, playerId });
    acceptTakeback({
      id: socket.sessionId,
      playerId: opponent.playerId,
    });
    // V3: Handle takeback by ending BGS and starting new one
    void resyncBgsFromHistory(
      socket.sessionId,
      opponent.botCompositeId,
      "takeback",
    ).catch((error: unknown) => {
      console.error("[ws] takeback rebuild failed", {
        error,
        sessionId: socket.sessionId,
      });
    });
    console.info("[ws] takeback-offer auto-accepted (bot opponent)", {
      sessionId: socket.sessionId,
      playerId,
      botCompositeId: opponent.botCompositeId,
    });
    broadcast(socket.sessionId, {
      type: "state",
      state: getSerializedState(socket.sessionId),
    });
    return;
  }

  offerTakeback({ id: socket.sessionId, playerId });
  sendToOpponent(socket.sessionId, socket.socketToken, {
    type: "takeback-offer",
    playerId,
  });
  console.info("[ws] takeback-offer processed", {
    sessionId: socket.sessionId,
    playerId,
  });
};

const handleTakebackAccept = (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "takeback-accept");
  if (playerId === null) return;

  const applied = acceptTakeback({
    id: socket.sessionId,
    playerId,
  });

  // The offer expired while it sat unanswered - the game has moved on since,
  // so there is no longer a turn both players agreed to undo. Say nothing to
  // the board: the client clears its own prompt when the game moves on, and
  // the state it already holds is the correct one.
  if (!applied) {
    console.info("[ws] takeback-accept ignored - offer no longer stands", {
      sessionId: socket.sessionId,
      playerId,
    });
    return;
  }

  // V3: If game has a bot, handle BGS reset
  const session = getSession(socket.sessionId);
  const botPlayer = session.players.host.botCompositeId
    ? session.players.host
    : session.players.joiner.botCompositeId
      ? session.players.joiner
      : null;
  if (botPlayer?.botCompositeId) {
    void resyncBgsFromHistory(
      socket.sessionId,
      botPlayer.botCompositeId,
      "takeback",
    ).catch((error: unknown) => {
      console.error("[ws] takeback rebuild failed", {
        error,
        sessionId: socket.sessionId,
      });
    });
  }

  console.info("[ws] takeback-accept processed", {
    sessionId: socket.sessionId,
    playerId,
  });
  broadcast(socket.sessionId, {
    type: "state",
    state: getSerializedState(socket.sessionId),
  });
};

const handleTakebackReject = (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "takeback-reject");
  if (playerId === null) return;

  rejectTakeback({
    id: socket.sessionId,
    playerId,
  });
  broadcast(socket.sessionId, {
    type: "takeback-rejected",
    playerId,
  });
  console.info("[ws] takeback-reject processed", {
    sessionId: socket.sessionId,
    playerId,
  });
};

const handleDrawOffer = async (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "draw-offer");
  if (playerId === null || socket.socketToken === null) return;

  const session = getSession(socket.sessionId);
  const opponentRole = socket.role === "host" ? "joiner" : "host";
  const opponent =
    opponentRole === "host" ? session.players.host : session.players.joiner;

  // V3: Server auto-rejects draw offers in bot games (no message to bot)
  if (opponent.botCompositeId) {
    socket.ctx.send(
      JSON.stringify({
        type: "draw-rejected",
        playerId: opponent.playerId,
      }),
    );
    console.info("[ws] draw-offer auto-rejected (bot game, V3 policy)", {
      sessionId: socket.sessionId,
      playerId,
      botCompositeId: opponent.botCompositeId,
    });
    return;
  }

  const offer = offerDraw({ id: socket.sessionId, playerId });
  if (offer === "unavailable") {
    socket.ctx.send(
      JSON.stringify({
        type: "error",
        message: DRAW_OFFER_UNAVAILABLE_MESSAGE,
      }),
    );
    return;
  }
  // This seat's offer already stands; the opponent has seen it.
  if (offer === "repeated") return;
  // The opponent offered too: the offers cross, which is an agreement.
  if (offer === "agreed") {
    await finishAcceptedDraw(socket, playerId);
    return;
  }

  // Regular player opponent - send via WebSocket
  sendToOpponent(socket.sessionId, socket.socketToken, {
    type: "draw-offer",
    playerId,
  });

  console.info("[ws] draw-offer processed", {
    sessionId: socket.sessionId,
    playerId,
  });
};

const handleDrawAccept = async (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "draw-accept");
  if (playerId === null) return;
  await finishAcceptedDraw(socket, playerId);
};

/**
 * Ends the game in a draw if the other seat's offer still stands. A stale or
 * absent offer changes nothing and tells the board nothing, as with takeback.
 */
const finishAcceptedDraw = async (
  socket: SessionSocket,
  playerId: PlayerId,
) => {
  const newState = acceptDraw({
    id: socket.sessionId,
    playerId,
  });
  if (!newState) {
    console.info("[ws] draw-accept ignored - no offer stands", {
      sessionId: socket.sessionId,
      playerId,
    });
    return;
  }
  console.info("[ws] draw-accept processed", {
    sessionId: socket.sessionId,
    playerId,
  });

  // Process rating update if game ended
  if (newState.status === "finished") {
    await processRatingUpdate(socket.sessionId);
    try {
      await persistCompletedGame(getSession(socket.sessionId));
    } catch (error) {
      console.error("[persistence] failed after draw", {
        error,
        sessionId: socket.sessionId,
      });
    }
    // Broadcast removal from live games list
    broadcastLiveGamesRemove(socket.sessionId);
    // Notify any bot players that the game ended
    endGameEngineSessions(socket.sessionId);
  }

  broadcast(socket.sessionId, {
    type: "state",
    state: getSerializedState(socket.sessionId),
  });
  sendMatchStatus(socket.sessionId);
};

const handleDrawReject = (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "draw-reject");
  if (playerId === null) return;

  rejectDraw({
    id: socket.sessionId,
    playerId,
  });
  broadcast(socket.sessionId, {
    type: "draw-rejected",
    playerId,
  });
  console.info("[ws] draw-reject processed", {
    sessionId: socket.sessionId,
    playerId,
  });
};

const handleRematchOffer = (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "rematch-offer");
  if (playerId === null || socket.socketToken === null) return;

  // A rematch is a new game, so a drain refuses it - and it refuses here, at the
  // OFFER, rather than letting the offer travel and fail on the opponent's
  // accept. `registerSession` would catch it either way; this is only about who
  // learns, and when. The game just finished is untouched: refusing a rematch
  // takes nothing away from it.
  if (readDrainState().draining) {
    socket.ctx.send(
      JSON.stringify({ type: "error", message: NEW_GAMES_PAUSED_MESSAGE }),
    );
    return;
  }

  const session = getSession(socket.sessionId);
  const opponentRole = socket.role === "host" ? "joiner" : "host";
  const opponent =
    opponentRole === "host" ? session.players.host : session.players.joiner;

  const offer = offerRematch({ id: socket.sessionId, playerId });
  if (offer === "unavailable") {
    socket.ctx.send(
      JSON.stringify({
        type: "error",
        message: REMATCH_OFFER_UNAVAILABLE_MESSAGE,
      }),
    );
    return;
  }

  // V3: server auto-accepts rematches for bots, through the offer like any
  // other accept, so there is one way in.
  if (opponent.botCompositeId) {
    try {
      const outcome = ensureRematchSession(socket.sessionId, opponent.playerId);
      if (!outcome) throw new Error("The bot's rematch accept found no offer.");
      broadcastRematchStarted(socket.sessionId, outcome.result);
      console.info("[ws] rematch-offer auto-accepted (bot opponent)", {
        sessionId: socket.sessionId,
        playerId,
        botCompositeId: opponent.botCompositeId,
        newGameId: outcome.result.newSession.id,
      });
    } catch (error) {
      console.error("[ws] rematch auto-accept failed", {
        error,
        sessionId: socket.sessionId,
        playerId,
      });
      socket.ctx.send(
        JSON.stringify({
          type: "error",
          message: "Unable to start a rematch right now.",
        }),
      );
    }
    return;
  }

  // This seat's offer already stands; the opponent has seen it.
  if (offer === "repeated") return;
  // The opponent offered too: the offers cross, which is an agreement.
  if (offer === "agreed") {
    handleRematchAccept(socket);
    return;
  }

  // Regular player opponent - send rematch offer via WebSocket
  sendToOpponent(socket.sessionId, socket.socketToken, {
    type: "rematch-offer",
    playerId,
  });

  console.info("[ws] rematch-offer processed", {
    sessionId: socket.sessionId,
    playerId,
  });
};

const handleRematchAccept = (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "rematch-accept");
  if (playerId === null) return;

  try {
    const outcome = ensureRematchSession(socket.sessionId, playerId);
    if (!outcome) {
      console.info("[ws] rematch-accept refused - no offer stands", {
        sessionId: socket.sessionId,
        playerId,
      });
      socket.ctx.send(
        JSON.stringify({ type: "error", message: NO_REMATCH_OFFER_MESSAGE }),
      );
      return;
    }
    broadcastRematchStarted(socket.sessionId, outcome.result);
    console.info("[ws] rematch-accept processed", {
      sessionId: socket.sessionId,
      playerId,
      rematchStatus: outcome.kind,
      newGameId: outcome.result.newSession.id,
    });
  } catch (error) {
    // A drain that begins between the offer and the accept lands here. Say the
    // same thing the offer would have said, rather than the generic failure.
    const message =
      error instanceof NewGamesPausedError
        ? error.message
        : "Unable to start a rematch right now.";
    console.error("[ws] rematch-accept failed", {
      error,
      sessionId: socket.sessionId,
      playerId,
    });
    socket.ctx.send(JSON.stringify({ type: "error", message }));
  }
};

const handleRematchReject = (socket: SessionSocket) => {
  const playerId = ensureAuthorizedPlayer(socket, "rematch-reject");
  if (playerId === null) return;

  rejectRematch({ id: socket.sessionId });
  broadcast(socket.sessionId, {
    type: "rematch-rejected",
    playerId,
  });
  console.info("[ws] rematch-reject processed", {
    sessionId: socket.sessionId,
    playerId,
  });
};

// ============================================================================
// Chat Handlers
// ============================================================================

/**
 * Get the number of players per team for a variant.
 * Used to determine if team chat should be enabled.
 */
const getPlayersPerTeam = (variant: string): number => {
  // Currently all variants are 1v1, but this is structured for future team variants
  switch (variant) {
    case "standard":
    case "classic":
    case "survival":
    default:
      return 1;
  }
};

/**
 * The allowed branch carries the channel back, narrowed.
 *
 * The wire schema types an inbound channel as a plain string on purpose (see
 * `clientMessageSchema`), so something has to turn a string into a `ChatChannel`
 * before the message is broadcast. That job belongs here, where the three
 * channels are already enumerated - each accepting branch names its own literal,
 * which narrows by proof rather than by assertion. A cast would have claimed the
 * same thing without checking it, which is the class of bug this whole change is
 * about.
 */
type ChatChannelValidation =
  | { allowed: true; channel: ChatChannel }
  | { allowed: false; reason?: string };

const validateChatChannelAccess = (
  socket: SessionSocket,
  channel: string,
): ChatChannelValidation => {
  const session = getSession(socket.sessionId);
  const isSpectator = socket.role === "spectator";

  if (channel === "game") {
    if (isSpectator) {
      return {
        allowed: false,
        reason: "Game chat is disabled for spectators.",
      };
    }
    return { allowed: true, channel: "game" };
  }

  if (channel === "team") {
    if (isSpectator) {
      return {
        allowed: false,
        reason: "Team chat is disabled for spectators.",
      };
    }
    const playersPerTeam = getPlayersPerTeam(session.config.variant);
    if (playersPerTeam <= 1) {
      return { allowed: false, reason: "Team chat is disabled in 1v1 games." };
    }
    return { allowed: true, channel: "team" };
  }

  if (channel === "audience") {
    if (!isSpectator) {
      return {
        allowed: false,
        reason: "Audience chat is only for spectators.",
      };
    }
    return { allowed: true, channel: "audience" };
  }

  return { allowed: false, reason: "Invalid channel." };
};

/**
 * A player chats under the name on their seat - the same name the scoreboard,
 * the live-games list and the finished game's record show, so a chat line can
 * be matched to a side. That holds for guests too now that the session names
 * them; chat no longer keeps a numbering scheme of its own.
 */
const getChatSenderName = (socket: SessionSocket): string => {
  if (socket.role === "spectator") {
    // A logged-in spectator chats under their account, resolved once at the
    // handshake by the same rule a seat uses. Anonymous spectators, and
    // accounts with no users row yet, fall through to the guest pool - which
    // the session holds for them, since they have no seat to carry a name.
    return (
      socket.authDisplayName ??
      assignSpectatorGuestName(socket.sessionId, socket.id)
    );
  }

  const session = getSession(socket.sessionId);
  const player =
    socket.role === "host" ? session.players.host : session.players.joiner;
  return player.displayName;
};

const sendChatError = (
  socket: SessionSocket,
  code: ChatErrorCode,
  message: string,
) => {
  socket.ctx.send(
    JSON.stringify({
      type: "chat-error",
      code,
      message,
    }),
  );
};

const broadcastChatMessage = (
  sessionId: string,
  channel: ChatChannel,
  senderId: string,
  senderName: string,
  text: string,
) => {
  const sockets = sessionSockets.get(sessionId);
  if (!sockets) return;

  const message = JSON.stringify({
    type: "chat-message",
    channel,
    senderId,
    senderName,
    text,
    timestamp: Date.now(),
  });

  sockets.forEach((entry) => {
    const isSpectator = entry.role === "spectator";

    // Filter based on channel visibility
    if (channel === "game" && isSpectator) return;
    if (channel === "audience" && !isSpectator) return;
    // For team chat, would need to filter by team - but currently all variants are 1v1

    try {
      entry.ctx.send(message);
    } catch (error) {
      console.error("Failed to send chat message", {
        error,
        sessionId,
        role: entry.role,
      });
    }
  });
};

const handleChatMessage = (
  socket: SessionSocket,
  channel: string,
  text: string,
) => {
  // Validate channel access
  const channelValidation = validateChatChannelAccess(socket, channel);
  if (!channelValidation.allowed) {
    sendChatError(
      socket,
      "INVALID_CHANNEL",
      channelValidation.reason ?? "Invalid channel",
    );
    return;
  }

  // Rate limiting - use the unique socket id
  const socketId = socket.id;
  if (!canSendMessage(socketId)) {
    sendChatError(
      socket,
      "RATE_LIMITED",
      "Please wait before sending another message.",
    );
    return;
  }

  // Content moderation
  const modResult = moderateMessage(text);
  if (!modResult.allowed) {
    const errorMessage =
      modResult.code === "TOO_LONG"
        ? "Message too long."
        : "Message not allowed.";
    sendChatError(socket, modResult.code ?? "MODERATION", errorMessage);
    return;
  }

  // Get sender display name
  const senderName = getChatSenderName(socket);

  // Broadcast to appropriate recipients (include socket.id for echo detection)
  broadcastChatMessage(
    socket.sessionId,
    channelValidation.channel,
    socket.id,
    senderName,
    text,
  );

  console.info("[ws] chat-message processed", {
    sessionId: socket.sessionId,
    channel: channelValidation.channel,
    senderName,
    textLength: text.length,
  });
};

const sendActionAck = (
  socket: SessionSocket,
  message: InboundActionRequestMessage,
) => {
  socket.ctx.send(
    JSON.stringify({
      type: "actionAck",
      requestId: message.requestId,
      action: message.action,
      serverTime: Date.now(),
    }),
  );
};

const sendActionNack = (
  socket: SessionSocket,
  message: InboundActionRequestMessage,
  code: ActionNackCode,
  options?: { retryable?: boolean; error?: unknown },
) => {
  socket.ctx.send(
    JSON.stringify({
      type: "actionNack",
      requestId: message.requestId,
      action: message.action,
      code,
      message: errorTextForClient(options?.error, undefined),
      retryable: options?.retryable ?? false,
      serverTime: Date.now(),
    }),
  );
};

const handleActionRequest = async (
  socket: SessionSocket,
  message: InboundActionRequestMessage,
) => {
  switch (message.action) {
    case "resign": {
      const playerId = ensureAuthorizedPlayer(socket, "resign");
      if (playerId === null) {
        sendActionNack(socket, message, "UNAUTHORIZED");
        return;
      }
      try {
        const newState = resignGame({
          id: socket.sessionId,
          playerId,
          timestamp: Date.now(),
          cause: "player",
        });
        sendActionAck(socket, message);
        logLine("[ws] action-resign processed", {
          sessionId: socket.sessionId,
          playerId,
        });
        if (newState.status === "finished") {
          await processRatingUpdate(socket.sessionId);
          try {
            await persistCompletedGame(getSession(socket.sessionId));
          } catch (error) {
            console.error("[persistence] failed after action resign", {
              error,
              sessionId: socket.sessionId,
            });
          }
          broadcastLiveGamesRemove(socket.sessionId);
          // Notify any bot players that the game ended
          endGameEngineSessions(socket.sessionId);
        }
        broadcast(socket.sessionId, {
          type: "state",
          state: getSerializedState(socket.sessionId),
        });
        sendMatchStatus(socket.sessionId);
      } catch (error) {
        console.error("[ws] action-resign failed", {
          error,
          sessionId: socket.sessionId,
        });
        sendActionNack(socket, message, "INTERNAL_ERROR", { error });
      }
      return;
    }
    case "offerDraw": {
      const playerId = ensureAuthorizedPlayer(socket, "draw-offer");
      if (playerId === null || socket.socketToken === null) {
        sendActionNack(socket, message, "UNAUTHORIZED");
        return;
      }
      const session = getSession(socket.sessionId);
      const opponentRole = socket.role === "host" ? "joiner" : "host";
      const opponent =
        opponentRole === "host" ? session.players.host : session.players.joiner;

      // V3: Server auto-rejects draw offers in bot games (no message to bot)
      if (opponent.botCompositeId) {
        socket.ctx.send(
          JSON.stringify({
            type: "draw-rejected",
            playerId: opponent.playerId,
          }),
        );
        sendActionAck(socket, message);
        console.info(
          "[ws] action-offerDraw auto-rejected (bot game, V3 policy)",
          {
            sessionId: socket.sessionId,
            playerId,
            botCompositeId: opponent.botCompositeId,
          },
        );
        return;
      }

      const offer = offerDraw({ id: socket.sessionId, playerId });
      if (offer === "unavailable") {
        sendActionNack(socket, message, "TOO_LATE", {
          error: new Error(DRAW_OFFER_UNAVAILABLE_MESSAGE),
        });
        return;
      }
      // This seat's offer already stands; the opponent has seen it.
      if (offer === "repeated") {
        sendActionAck(socket, message);
        return;
      }
      // The opponent offered too: the offers cross, which is an agreement.
      if (offer === "agreed") {
        sendActionAck(socket, message);
        await finishAcceptedDraw(socket, playerId);
        return;
      }

      sendToOpponent(socket.sessionId, socket.socketToken, {
        type: "draw-offer",
        playerId,
      });
      sendActionAck(socket, message);
      console.info("[ws] action-offerDraw processed", {
        sessionId: socket.sessionId,
        playerId,
      });
      return;
    }
    case "requestTakeback": {
      const playerId = ensureAuthorizedPlayer(socket, "takeback-offer");
      if (playerId === null || socket.socketToken === null) {
        sendActionNack(socket, message, "UNAUTHORIZED");
        return;
      }
      const session = getSession(socket.sessionId);
      const opponentRole = socket.role === "host" ? "joiner" : "host";
      const opponent =
        opponentRole === "host" ? session.players.host : session.players.joiner;
      // V3: Takeback auto-accepted by bot, need to handle BGS
      if (opponent.botCompositeId) {
        offerTakeback({ id: socket.sessionId, playerId });
        acceptTakeback({
          id: socket.sessionId,
          playerId: opponent.playerId,
        });
        // V3: Handle takeback by ending BGS and starting new one
        void resyncBgsFromHistory(
          socket.sessionId,
          opponent.botCompositeId,
          "takeback",
        ).catch((error: unknown) => {
          console.error("[ws] takeback rebuild failed", {
            error,
            sessionId: socket.sessionId,
          });
        });
        sendActionAck(socket, message);
        console.info(
          "[ws] action-requestTakeback auto-accepted (bot opponent)",
          {
            sessionId: socket.sessionId,
            playerId,
            botCompositeId: opponent.botCompositeId,
          },
        );
        broadcast(socket.sessionId, {
          type: "state",
          state: getSerializedState(socket.sessionId),
        });
        return;
      }
      offerTakeback({ id: socket.sessionId, playerId });
      sendToOpponent(socket.sessionId, socket.socketToken, {
        type: "takeback-offer",
        playerId,
      });
      sendActionAck(socket, message);
      console.info("[ws] action-requestTakeback processed", {
        sessionId: socket.sessionId,
        playerId,
      });
      return;
    }
    case "giveTime": {
      const payload = giveTimePayloadSchema.safeParse(message.payload);
      if (!payload.success) {
        sendActionNack(socket, message, "INVALID_SECONDS");
        return;
      }
      const { seconds } = payload.data;
      const playerId = ensureAuthorizedPlayer(socket, "give-time");
      if (playerId === null) {
        sendActionNack(socket, message, "UNAUTHORIZED");
        return;
      }
      try {
        giveTime({
          id: socket.sessionId,
          playerId,
          seconds,
        });
        sendActionAck(socket, message);
        console.info("[ws] action-giveTime processed", {
          sessionId: socket.sessionId,
          playerId,
          seconds,
        });
        broadcast(socket.sessionId, {
          type: "state",
          state: getSerializedState(socket.sessionId),
        });
      } catch (error) {
        console.error("[ws] action-giveTime failed", {
          error,
          sessionId: socket.sessionId,
        });
        sendActionNack(socket, message, "INTERNAL_ERROR", { error });
      }
      return;
    }
    case "offerRematch": {
      const playerId = ensureAuthorizedPlayer(socket, "rematch-offer");
      if (playerId === null || socket.socketToken === null) {
        sendActionNack(socket, message, "UNAUTHORIZED");
        return;
      }
      const session = getSession(socket.sessionId);
      const opponentRole = socket.role === "host" ? "joiner" : "host";
      const opponent =
        opponentRole === "host" ? session.players.host : session.players.joiner;

      const offer = offerRematch({ id: socket.sessionId, playerId });
      if (offer === "unavailable") {
        sendActionNack(socket, message, "REMATCH_NOT_AVAILABLE", {
          error: new Error(REMATCH_OFFER_UNAVAILABLE_MESSAGE),
        });
        return;
      }

      // V3: server auto-accepts rematches for bots, through the offer
      if (opponent.botCompositeId) {
        try {
          const outcome = ensureRematchSession(
            socket.sessionId,
            opponent.playerId,
          );
          if (!outcome) {
            throw new Error("The bot's rematch accept found no offer.");
          }
          sendActionAck(socket, message);
          broadcastRematchStarted(socket.sessionId, outcome.result);
          console.info(
            "[ws] action-offerRematch auto-accepted (bot opponent)",
            {
              sessionId: socket.sessionId,
              playerId,
              botCompositeId: opponent.botCompositeId,
              newGameId: outcome.result.newSession.id,
            },
          );
        } catch (error) {
          console.error("[ws] action-offerRematch auto-accept failed", {
            error,
            sessionId: socket.sessionId,
            playerId,
          });
          sendActionNack(socket, message, "REMATCH_NOT_AVAILABLE", { error });
        }
        return;
      }

      // This seat's offer already stands; the opponent has seen it.
      if (offer === "repeated") {
        sendActionAck(socket, message);
        return;
      }
      // The opponent offered too: the offers cross, which is an agreement.
      if (offer === "agreed") {
        try {
          const outcome = ensureRematchSession(socket.sessionId, playerId);
          if (!outcome) throw new Error("The crossed rematch offer is gone.");
          sendActionAck(socket, message);
          broadcastRematchStarted(socket.sessionId, outcome.result);
        } catch (error) {
          console.error("[ws] action-offerRematch agreement failed", {
            error,
            sessionId: socket.sessionId,
            playerId,
          });
          sendActionNack(socket, message, "REMATCH_NOT_AVAILABLE", { error });
        }
        return;
      }

      // Regular player opponent - send rematch offer via WebSocket
      sendToOpponent(socket.sessionId, socket.socketToken, {
        type: "rematch-offer",
        playerId,
      });
      sendActionAck(socket, message);
      console.info("[ws] action-offerRematch processed", {
        sessionId: socket.sessionId,
        playerId,
      });
      return;
    }
    case "respondRematch": {
      const decision = (
        message.payload as { decision?: RematchDecision } | undefined
      )?.decision;
      if (decision !== "accepted" && decision !== "declined") {
        sendActionNack(socket, message, "INVALID_PAYLOAD");
        return;
      }
      const playerId = ensureAuthorizedPlayer(
        socket,
        decision === "accepted" ? "rematch-accept" : "rematch-reject",
      );
      if (playerId === null) {
        sendActionNack(socket, message, "UNAUTHORIZED");
        return;
      }
      try {
        if (decision === "accepted") {
          const outcome = ensureRematchSession(socket.sessionId, playerId);
          if (!outcome) {
            console.info("[ws] action-respondRematch refused - no offer", {
              sessionId: socket.sessionId,
              playerId,
            });
            sendActionNack(socket, message, "REMATCH_NOT_AVAILABLE", {
              error: new Error(NO_REMATCH_OFFER_MESSAGE),
            });
            return;
          }
          sendActionAck(socket, message);
          broadcastRematchStarted(socket.sessionId, outcome.result);
          console.info("[ws] action-respondRematch accept processed", {
            sessionId: socket.sessionId,
            playerId,
            rematchStatus: outcome.kind,
            newGameId: outcome.result.newSession.id,
          });
        } else {
          rejectRematch({ id: socket.sessionId });
          sendActionAck(socket, message);
          broadcast(socket.sessionId, {
            type: "rematch-rejected",
            playerId,
          });
          console.info("[ws] action-respondRematch decline processed", {
            sessionId: socket.sessionId,
            playerId,
          });
        }
      } catch (error) {
        console.error("[ws] action-respondRematch failed", {
          error,
          sessionId: socket.sessionId,
          playerId,
        });
        const nackCode: ActionNackCode =
          decision === "accepted" ? "REMATCH_NOT_AVAILABLE" : "INTERNAL_ERROR";
        sendActionNack(socket, message, nackCode, { error });
      }
      return;
    }
    default: {
      sendActionNack(socket, message, "UNKNOWN_ACTION");
    }
  }
};

const handleClientMessage = async (
  socket: SessionSocket,
  raw: string | ArrayBuffer,
) => {
  let payload: InboundClientMessage;
  try {
    payload = parseMessage(raw);
  } catch (error) {
    socket.ctx.send(
      JSON.stringify({
        type: "error",
        message: (error as Error).message ?? "Malformed message",
      }),
    );
    return;
  }

  switch (payload.type) {
    case "submit-move":
      try {
        await handleMove(socket, payload);
      } catch (error) {
        // A refused move is the client's to read. A failed write is ours, and
        // the client gets no detail of it.
        if (isDatabaseError(error)) {
          console.error("[persistence] failed during a move", {
            error,
            sessionId: socket.sessionId,
          });
        }
        socket.ctx.send(
          JSON.stringify({
            type: "error",
            message: errorTextForClient(error, "Move could not be applied"),
          }),
        );
      }
      break;
    case "resign":
      await handleResign(socket);
      break;
    case "takeback-offer":
      handleTakebackOffer(socket);
      break;
    case "takeback-accept":
      handleTakebackAccept(socket);
      break;
    case "takeback-reject":
      handleTakebackReject(socket);
      break;
    case "draw-offer":
      await handleDrawOffer(socket);
      break;
    case "draw-accept":
      await handleDrawAccept(socket);
      break;
    case "draw-reject":
      handleDrawReject(socket);
      break;
    case "rematch-offer":
      handleRematchOffer(socket);
      break;
    case "rematch-accept":
      handleRematchAccept(socket);
      break;
    case "rematch-reject":
      handleRematchReject(socket);
      break;
    case "action-request":
      await handleActionRequest(socket, payload);
      break;
    case "chat-message":
      handleChatMessage(socket, payload.channel, payload.text);
      break;
    case "ping":
      socket.ctx.send(JSON.stringify({ type: "pong", timestamp: Date.now() }));
      break;
    default:
      socket.ctx.send(
        JSON.stringify({ type: "error", message: "Unknown message type" }),
      );
  }
};

/** What the page hears as the close of its socket: see the upgrade below. */
interface GameSocketRefusal {
  code: number;
  reason: string;
}

interface GameSocketMeta {
  sessionId: string;
  socketToken: string | null; // null for spectators
  player: SessionPlayer | null; // null for spectators
  isSpectator: boolean;
  /**
   * A logged-in SPECTATOR's account display name. Absent for an anonymous
   * spectator, for an account with no users row yet, and for players - who
   * carry their name on their seat instead.
   *
   * Optional rather than an empty-string sentinel, so "not applicable here"
   * cannot be mistaken for a real name. It is for DISPLAY ONLY and must never
   * become an authorization input: a seat token is the only thing that grants
   * anything on this socket.
   */
  authDisplayName?: string;
}

interface GameSocketEnv {
  Variables: UserEnv["Variables"] & {
    gameSocketMeta?: GameSocketMeta;
    /** Set instead of the meta when a player's page must stop trying. */
    gameSocketRefusal?: GameSocketRefusal;
  };
}

const isAllowedWsOrigin = createWsOriginCheck(
  process.env.NODE_ENV,
  process.env.ADDITIONAL_WS_ORIGINS,
);

const checkOrigin = (c: Context): boolean => {
  const origin = c.req.header("origin");
  if (!isAllowedWsOrigin(origin) && !isAppOrigin(origin)) {
    console.warn("[ws] rejected connection from unauthorized origin", {
      origin,
    });
    return false;
  }
  return true;
};

const originCheckMiddleware: MiddlewareHandler = async (c, next) => {
  if (!checkOrigin(c)) {
    return c.text("Unauthorized origin", 403);
  }
  await next();
};

const roleOf = (c: Context) => (c.req.query("token") ? "player" : "spectator");

/**
 * Ahead of the account lookup, so that a refused origin asks nobody and uses up
 * no ticket. The record names the game: until it did, a 403 could not be tied to
 * any game at all, which is half of why the 2026-08-03 dead-board reports were
 * undiagnosable.
 */
const gameOriginCheck: MiddlewareHandler = async (c, next) => {
  if (!checkOrigin(c)) {
    recordSocketConnect(c.req.param("id") ?? "", {
      role: roleOf(c),
      outcome: "rejected-origin",
    });
    return c.text("Unauthorized origin", 403);
  }
  await next();
};

/**
 * Optional account lookup for every game upgrade.
 *
 * Authentication completes before the seat compare-and-set. This wrapper
 * calls downstream exactly once and does not put it inside an auth catch, so a
 * later database or socket failure cannot retry the handshake.
 */
const gameOptionalAuth: MiddlewareHandler<GameSocketEnv> = async (c, next) => {
  const who = await whoIsOnSocket(c);
  if (who.kind === "rejected") {
    recordSocketConnect(c.req.param("id") ?? "", {
      role: roleOf(c),
      outcome: "rejected-login",
    });
    return c.text("Unauthorized", 401);
  }
  if (who.kind === "user") c.set("user", who.user);
  await next();
};

/**
 * The name a SPECTATOR should chat under, or undefined for an anonymous one.
 *
 * A spectator has no seat, so nothing else on the socket says who they are.
 * `getOptionalUserMiddleware` has already put the account on the context if the
 * request carried a valid session; this turns that into the same name a SEAT
 * would get, via the same helper (`getDisplayNameForAuthUser`, which prefers
 * capitalizedDisplayName). Resolved once here rather than per message: it
 * cannot change while the socket is open, and the chat path should not carry a
 * database read.
 *
 * BEST-EFFORT ON PURPOSE, and the try/catch is load-bearing rather than
 * defensive habit. The caller wraps `getSession` AND `next()` in one broad
 * catch that answers "Game not found", so a database hiccup in here would tell
 * a spectator that a game which demonstrably exists does not - optional
 * identity must never make WATCHING depend on the user database. On failure the
 * spectator is simply anonymous and gets a guest name, which is exactly today's
 * behaviour.
 *
 * Undefined is also the ordinary answer for a logged-in account with no users
 * row yet: that is the sign-up display-name flow, and it is a contract of
 * `getDisplayNameForAuthUser`, not a failure - so only the throw is logged.
 */
const resolveSpectatorDisplayName = async (
  c: Context,
): Promise<string | undefined> => {
  const user = c.get("user") as { id?: string } | undefined;
  if (!user?.id) {
    return undefined;
  }
  try {
    return await getDisplayNameForAuthUser(user.id);
  } catch (error) {
    // No account identifier is ADDED here, deliberately: which spectator it
    // was says nothing useful about a database failure. That is not a claim
    // that the line carries none - the error is logged and a driver error can
    // carry its own details.
    console.warn(
      "[ws] spectator display-name lookup failed, using a guest name",
      {
        error,
      },
    );
    return undefined;
  }
};

const gameSocketAuth: MiddlewareHandler<GameSocketEnv> = async (c, next) => {
  const sessionId = c.req.param("id");
  if (!sessionId) {
    return c.text("Missing session id", 400);
  }

  const socketToken = c.req.query("token");
  const role = roleOf(c);

  // If no token provided, this is a spectator connection
  if (!socketToken) {
    // Distinguishes the two ways this try can end. `getSession` is not the only
    // thing inside it - `next()` is too - so without this flag anything that
    // throws AFTER a game was found would be recorded as `game-not-found` for a
    // game that demonstrably exists. That false pair (`authorized` then
    // `game-not-found`) would land on precisely the authorized-but-never-opened
    // case this record exists to identify. The response is unchanged either way.
    let found = false;
    // Verify game exists and is spectatable
    try {
      const session = getSession(sessionId);
      found = true;
      const isSpectatable =
        session.status === "ready" || session.status === "in-progress";
      if (!isSpectatable) {
        recordSocketConnect(sessionId, { role, outcome: "not-spectatable" });
        const message =
          session.status === "waiting"
            ? "Game not yet spectatable"
            : "Game not available for live spectating";
        return c.text(message, 400);
      }
      c.set("gameSocketMeta", {
        sessionId,
        socketToken: null,
        player: null,
        isSpectator: true,
        authDisplayName: await resolveSpectatorDisplayName(c),
      } satisfies GameSocketMeta);
      recordSocketConnect(sessionId, { role, outcome: "authorized" });
      await next();
      return;
    } catch {
      if (!found) {
        recordSocketConnect(sessionId, { role, outcome: "game-not-found" });
      }
      return c.text("Game not found", 404);
    }
  }

  // Player connection with token
  const resolved = resolveSessionForSocketToken({
    id: sessionId,
    socketToken,
  });

  if (resolved.kind === "game-not-found") {
    recordSocketConnect(sessionId, { role, outcome: "game-not-found" });
    c.set("gameSocketRefusal", {
      code: GAME_SOCKET_GONE_CLOSE_CODE,
      reason: "Game not found",
    } satisfies GameSocketRefusal);
    await next();
    return;
  }

  if (resolved.kind === "rejected-token") {
    recordSocketConnect(sessionId, { role, outcome: "rejected-token" });
    console.warn("[ws] rejected connection with invalid token", {
      sessionId,
      role,
    });
    // The seat was opened elsewhere while this page had no connection.
    c.set("gameSocketRefusal", {
      code: SEAT_MOVED_CLOSE_CODE,
      reason: "Seat opened elsewhere",
    } satisfies GameSocketRefusal);
    await next();
    return;
  }

  const user = c.get("user");
  if (user?.id) {
    let displayName: string | undefined;
    try {
      displayName = await getDisplayNameForAuthUser(user.id);
    } catch (error) {
      console.error("[ws] account display-name lookup failed", {
        sessionId,
        error,
      });
      return c.text("Your account is not ready yet. Please try again.", 503);
    }
    const reconciliation = reconcileAuthenticatedSeat({
      id: sessionId,
      credential: socketToken,
      credentialKind: "socket",
      authUserId: user.id,
      displayName,
    });
    if (reconciliation.kind === "account-conflict") {
      return c.text("This seat belongs to another account.", 403);
    }
    if (reconciliation.kind === "invalid-name") {
      return c.text("Your account is not ready yet. Please try again.", 503);
    }
    if (reconciliation.kind === "credential-not-found") {
      return c.text("This seat is no longer available.", 409);
    }
    resolved.player = reconciliation.player;
    sendMatchStatus(sessionId);
  }

  c.set("gameSocketMeta", {
    sessionId,
    socketToken,
    player: resolved.player,
    isSpectator: false,
  } satisfies GameSocketMeta);

  // `authorized` with no `opened` after it is a connection the server accepted
  // and the client never completed.
  recordSocketConnect(sessionId, { role, outcome: "authorized" });

  await next();
};

export const registerGameSocketRoute = (app: Hono) => {
  app.get(
    "/ws/games/:id",
    gameOriginCheck,
    // Ahead of gameSocketAuth so a spectator can be named and a player seat
    // can promote before any state or chat leaves the server. An absent or
    // invalid session remains anonymous; a valid account's later name lookup
    // has explicit failure semantics in gameSocketAuth.
    gameOptionalAuth,
    gameSocketAuth,
    upgradeWebSocket((c) => {
      const refusal = c.get("gameSocketRefusal") as
        | GameSocketRefusal
        | undefined;
      if (refusal) {
        return {
          onOpen(_event: Event, ws: WSContext) {
            // A browser cannot read the HTTP status of a refused upgrade,
            // only a close code, so the socket opens just to be closed.
            ws.close(refusal.code, refusal.reason);
          },
        };
      }
      const meta = c.get("gameSocketMeta") as GameSocketMeta | undefined;
      if (!meta) {
        throw new Error("Game socket metadata missing");
      }
      const { sessionId, socketToken, player, isSpectator } = meta;

      return {
        onOpen(_event: Event, ws: WSContext) {
          recordSocketConnect(sessionId, {
            role: isSpectator ? "spectator" : "player",
            outcome: "opened",
          });
          if (isSpectator) {
            // Spectator connection
            const entry: SessionSocket = {
              ctx: ws,
              sessionId,
              socketToken: null,
              role: "spectator",
              id: generateSocketId(),
              authDisplayName: meta.authDisplayName,
            };
            addSocket(entry);
            incrementSpectatorCount(sessionId);
            broadcastLiveGamesUpsert(sessionId); // Update spectator count in list
            // Named on arrival, not on their first message, so a spectator is
            // somebody for as long as they are here.
            //
            // Only for an anonymous one. A logged-in spectator already has a
            // name, and taking a guest name for them as well would spend one
            // from a pool that `namesInUse` is trying to keep distinct.
            if (entry.authDisplayName === undefined) {
              assignSpectatorGuestName(sessionId, entry.id);
            }
            console.info("[ws] spectator connected", { sessionId });
            sendWelcome(entry);
            sendStateOnce(entry);
            sendMatchStatusOnce(entry);
          } else {
            // Player connection
            const entry: SessionSocket = {
              ctx: ws,
              sessionId,
              socketToken: socketToken!,
              role: player!.role,
              id: generateSocketId(),
            };
            addSocket(entry);
            updateConnectionState({
              id: sessionId,
              socketToken: socketToken!,
              connected: true,
            });
            logLine("[ws] connected", {
              sessionId,
              playerId: getSocketPlayerId(entry),
            });
            sendWelcome(entry);
            sendStateOnce(entry);
            sendMatchStatus(sessionId);
            startOpeningWalks(sessionId);

            // V3: Initialize BGS for bot games on first player connection
            void initializeBotGameOnStart(sessionId);
          }
        },
        onMessage(event: WSMessageEvent, ws: WSContext) {
          const entry = getEntryForContext(ws);
          if (!entry) {
            console.warn("[ws] received message for unknown socket");
            return;
          }

          const raw = event.data as string | ArrayBuffer;

          // Spectators can only send ping and chat messages
          if (entry.role === "spectator") {
            if (typeof raw === "string") {
              try {
                const msg = JSON.parse(raw) as { type?: string };
                if (msg.type === "ping") {
                  ws.send(
                    JSON.stringify({ type: "pong", timestamp: Date.now() }),
                  );
                  return;
                }
                if (msg.type === "chat-message") {
                  // Allow spectators to send chat messages (handled below)
                  void handleClientMessage(entry, raw).catch(
                    (error: unknown) => {
                      console.error("[ws] failed to handle spectator chat", {
                        error,
                        sessionId: entry.sessionId,
                      });
                      ws.send(
                        JSON.stringify({
                          type: "error",
                          message: errorTextForClient(
                            error,
                            "Chat message processing failed",
                          ),
                        }),
                      );
                    },
                  );
                  return;
                }
              } catch {
                // Ignore parse errors
              }
            }
            ws.send(
              JSON.stringify({
                type: "error",
                message: "Spectators cannot send game messages",
              }),
            );
            return;
          }

          void handleClientMessage(entry, raw).catch((error: unknown) => {
            console.error("[ws] failed to handle message", {
              error,
              sessionId: entry.sessionId,
              role: entry.role,
            });
            ws.send(
              JSON.stringify({
                type: "error",
                message: errorTextForClient(error, "Message processing failed"),
              }),
            );
          });
        },
        onClose(_event: CloseEvent, ws: WSContext) {
          const entry = getEntryForContext(ws);
          if (!entry) {
            return;
          }
          recordSocketConnect(entry.sessionId, {
            role: entry.role === "spectator" ? "spectator" : "player",
            outcome: "closed",
          });
          removeSocket(entry);

          // Clean up chat rate limit entry
          clearRateLimitEntry(entry.id);

          if (entry.role === "spectator") {
            // Spectator disconnect
            releaseSpectatorGuestName(entry.sessionId, entry.id);
            decrementSpectatorCount(entry.sessionId);
            broadcastLiveGamesUpsert(entry.sessionId); // Update spectator count
            console.info("[ws] spectator disconnected", {
              sessionId: entry.sessionId,
            });
          } else if (
            seatHasOtherSocket(sessionSockets.get(entry.sessionId), entry)
          ) {
            // The seat is still held by another tab, or by the socket that
            // replaced this one, so the player has not gone anywhere.
            console.info("[ws] socket closed, seat still held elsewhere", {
              sessionId: entry.sessionId,
              role: entry.role,
            });
          } else {
            // Player disconnect
            updateConnectionState({
              id: entry.sessionId,
              socketToken: entry.socketToken!,
              connected: false,
            });
            sendMatchStatus(entry.sessionId);
            logLine("[ws] disconnected", {
              sessionId: entry.sessionId,
              role: entry.role,
            });
          }
        },
      };
    }),
  );

  // Lobby WebSocket for matchmaking game list
  app.get(
    "/ws/lobby",
    originCheckMiddleware,
    upgradeWebSocket(() => {
      return {
        onOpen(_event: Event, ws: WSContext) {
          // Store raw socket reference for lobby broadcasts
          if (ws.raw && typeof ws.raw === "object") {
            addLobbyConnection(ws.raw as WebSocket);
          }
          console.info("[ws-lobby] client connected");
          // Send current games immediately
          const games = listMatchmakingGames();
          ws.send(JSON.stringify({ type: "games", games }));
        },
        onMessage(event: WSMessageEvent, ws: WSContext) {
          // Handle ping messages to keep connection alive
          const raw = event.data as string | ArrayBuffer;
          if (typeof raw === "string") {
            try {
              const msg = JSON.parse(raw) as { type?: string };
              if (msg.type === "ping") {
                ws.send(
                  JSON.stringify({ type: "pong", timestamp: Date.now() }),
                );
              }
            } catch {
              // Ignore parse errors
            }
          }
        },
        onClose(_event: CloseEvent, ws: WSContext) {
          if (ws.raw && typeof ws.raw === "object") {
            removeLobbyConnection(ws.raw as WebSocket);
          }
          console.info("[ws-lobby] client disconnected");
        },
      };
    }),
  );

  // Live Games WebSocket for spectator list updates
  app.get(
    "/ws/live-games",
    originCheckMiddleware,
    upgradeWebSocket(() => {
      return {
        onOpen(_event: Event, ws: WSContext) {
          // Store raw socket reference for live games broadcasts
          if (ws.raw && typeof ws.raw === "object") {
            addLiveGamesConnection(ws.raw as WebSocket);
          }
          console.info("[ws-live-games] client connected");
          // Send current live games immediately
          const games = listLiveGames(100);
          const snapshotMsg = JSON.stringify({ type: "snapshot", games });
          console.info("[ws-live-games] sending snapshot", {
            gamesCount: games.length,
          });
          ws.send(snapshotMsg);
        },
        onMessage(event: WSMessageEvent, ws: WSContext) {
          // Handle ping messages to keep connection alive
          const raw = event.data as string | ArrayBuffer;
          if (typeof raw === "string") {
            try {
              const msg = JSON.parse(raw) as { type?: string };
              if (msg.type === "ping") {
                ws.send(
                  JSON.stringify({ type: "pong", timestamp: Date.now() }),
                );
              }
            } catch {
              // Ignore parse errors
            }
          }
        },
        onClose(_event: CloseEvent, ws: WSContext) {
          if (ws.raw && typeof ws.raw === "object") {
            removeLiveGamesConnection(ws.raw as WebSocket);
          }
          console.info("[ws-live-games] client disconnected");
        },
      };
    }),
  );

  return websocket;
};
