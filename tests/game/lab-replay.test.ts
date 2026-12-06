/**
 * A lab game's file is the site's replay body (board task 6ce83035).
 *
 * The game here is played by the bot client's built-in naive policy on both
 * sides, refereed by the shared GameState, as the 4090 generator plays one.
 */
import { describe, expect, it } from "bun:test";
import {
  handleApplyMove,
  handleEvaluatePosition,
  handleStartGameSession,
} from "../../official-custom-bot-client/src/dumb-bot";
import { GameState } from "../../shared/domain/game-state";
import { BOT_GAME_TIME_CONTROL } from "../../shared/domain/game-utils";
import type {
  GameConfiguration,
  PlayerId,
} from "../../shared/domain/game-types";
import { buildStandardInitialState } from "../../shared/domain/standard-setup";
import { buildStoredGameClocks } from "../../server/games/stored-rows";
import { moveFromStandardNotation } from "../../shared/domain/standard-notation";
import {
  buildLabReplayBody,
  labGameId,
  type LabGameRecord,
} from "../../scripts/lab-games/lab-replay";

const config: GameConfiguration = {
  variant: "standard",
  randomStart: false,
  timeControl: BOT_GAME_TIME_CONTROL,
  rated: false,
  boardWidth: 6,
  boardHeight: 6,
  variantConfig: buildStandardInitialState(6, 6),
};

/** Plays one naive-vs-naive game to the end. */
const playNaiveGame = (gameId: string): LabGameRecord => {
  let referee = new GameState(config, 0);
  const bgsConfig = {
    variant: config.variant,
    boardWidth: config.boardWidth,
    boardHeight: config.boardHeight,
    initialState: referee.getInitialState(),
  };
  const ids: Record<PlayerId, string> = { 1: `${gameId}-1`, 2: `${gameId}-2` };
  for (const playerId of [1, 2] as const) {
    handleStartGameSession({
      type: "start_game_session",
      bgsId: ids[playerId],
      botId: "naive",
      config: bgsConfig,
    });
  }
  const moves: string[] = [];
  for (let ply = 0; referee.status === "playing" && ply < 200; ply++) {
    const mover = referee.turn;
    const { bestMove } = handleEvaluatePosition({
      type: "evaluate_position",
      bgsId: ids[mover],
      expectedPly: ply,
    });
    referee = referee.applyGameAction({
      kind: "move",
      move: moveFromStandardNotation(bestMove, config.boardHeight),
      playerId: mover,
      timestamp: 0,
    });
    moves.push(bestMove);
    for (const playerId of [1, 2] as const) {
      handleApplyMove({
        type: "apply_move",
        bgsId: ids[playerId],
        expectedPly: ply,
        move: bestMove,
      });
    }
  }
  if (!referee.result) throw new Error("the test game did not finish");
  return {
    gameId,
    startedAtMs: Date.UTC(2026, 11, 6, 12),
    config,
    moves,
    result: referee.result,
    clocks: buildStoredGameClocks(gameId, referee),
    seats: {
      1: {
        botId: "dw-transformer",
        name: "Superhuman Bot",
        appearance: { color: "purple", catStyle: "cat82.svg" },
      },
      2: {
        botId: "dw-easy",
        name: "Normal Bot",
        appearance: { color: "pink" },
      },
    },
  };
};

describe("a lab game's replay body", () => {
  const record = playNaiveGame(labGameId("2026-12-06", 1));
  const body = buildLabReplayBody(record);

  it("is a finished replay with the lab id and source", () => {
    expect(body.kind).toBe("replay");
    expect(body.gameId).toBe("lab-2026-12-06-01");
    expect(body.matchStatus.id).toBe(body.gameId);
    expect(body.source).toBe("lab");
    expect(body.views).toBe(0);
    expect(body.state.status).toBe("finished");
    expect(body.state.result?.winner).toBe(record.result.winner);
    expect(body.state.history.map((entry) => entry.notation)).toEqual(
      record.moves,
    );
  });

  it("stores the seats as the site stores a bot game's seats", () => {
    expect(body.matchType).toBe("friend");
    const seats = body.matchStatus.players.map((p) => ({
      role: p.role,
      playerId: p.playerId,
      displayName: p.displayName,
      configType: p.configType,
      pawnColor: p.appearance?.pawnColor,
      catSkin: p.appearance?.catSkin,
      mouseSkin: p.appearance?.mouseSkin,
    }));
    expect(seats).toEqual([
      {
        role: "host",
        playerId: 1,
        displayName: "Superhuman Bot",
        configType: "bot",
        pawnColor: "purple",
        catSkin: "cat82.svg",
        mouseSkin: "default",
      },
      {
        role: "joiner",
        playerId: 2,
        displayName: "Normal Bot",
        configType: "bot",
        pawnColor: "pink",
        catSkin: "default",
        mouseSkin: "default",
      },
    ]);
    expect(body.matchStatus.players.every((p) => p.elo === undefined)).toBe(
      true,
    );
  });

  it("is untimed and unrated with zero clocks, like a site bot game", () => {
    expect(body.state.config.timeControl).toEqual(BOT_GAME_TIME_CONTROL);
    expect(body.state.config.rated).toBe(false);
    // As a site bot game stores them (wallgame.io/api/games/2Fw264Jc,
    // 2026-12-06: timeLeft {1:0,2:0}, every move [0,0]).
    expect(body.state.timeLeft).toEqual({ 1: 0, 2: 0 });
    expect(body.state.history.map((e) => e.timeLeftSeconds)).toEqual(
      record.moves.map(() => [0, 0]),
    );
    expect(body).not.toHaveProperty("shareUrl");
  });

  it("refuses an id a site game could have", () => {
    expect(() => buildLabReplayBody({ ...record, gameId: "v5P09s6K" })).toThrow(
      "not a lab game id",
    );
  });
});
