/**
 * A stored game's replay, built from its stored rows with no database attached:
 * the body GET /api/games/:id answers for a finished game.
 *
 * This lives apart from game-queries.ts for the reason replay-match-score.ts
 * does: `server/db/index.ts` opens a Postgres pool at import time. A script
 * that builds a replay from rows it already holds (the 4090's lab games for the
 * daily videos, board task 6ce83035) must get exactly the site's body, so it
 * calls this same code rather than a copy, and needs no DATABASE_URL.
 */
import { GameState } from "../../shared/domain/game-state";
import { clonePawns } from "../../shared/domain/pawns";
import {
  RESIGN_CAUSES,
  type GameConfiguration,
  type GameResult,
  type GameSnapshot,
  type GameInitialState,
  type PlayerAppearance,
  type PlayerId,
  type PuzzleRef,
  type SerializedGameState,
  type TimeControlConfig,
  type TimeControlPreset,
  type Variant,
} from "../../shared/domain/game-types";
import { timeControlConfigFromPreset } from "../../shared/domain/game-utils";
import { moveFromStandardNotation } from "../../shared/domain/standard-notation";
import {
  storedGameClocksSchema,
  type StoredGameClocks,
} from "../../shared/contracts/game-clocks";
import {
  resolveReplayMatchScore,
  resolveResultFromPlayers,
  type SeriesStandingRow,
} from "./replay-match-score";

export const parseStoredVariant = (value: string): Variant => {
  if (
    value === "standard" ||
    value === "animal-cycle" ||
    value === "classic" ||
    value === "survival"
  ) {
    return value;
  }
  throw new Error(`Unsupported stored variant: ${value}`);
};

const resolveTimeControl = (
  stored: string,
  configParameters: unknown,
): TimeControlConfig => {
  const parameters = configParameters as { timeControl?: TimeControlConfig };
  if (parameters?.timeControl) {
    return parameters.timeControl;
  }
  if (stored !== "custom") {
    return timeControlConfigFromPreset(stored as TimeControlPreset);
  }
  return timeControlConfigFromPreset("rapid");
};

/**
 * Resolve variant config from DB configParameters.
 * Throws if initialState is missing - all games must have their initial state saved.
 */
const resolveVariantConfig = (
  configParameters: unknown,
  gameId: string,
): GameInitialState => {
  const parameters = configParameters as {
    initialState?: GameInitialState;
  };

  if (!parameters?.initialState) {
    throw new Error(
      `Game ${gameId} is missing initialState in configParameters. Run backfill migration.`,
    );
  }

  return parameters.initialState;
};

export interface ReplayGameData {
  matchStatus: GameSnapshot;
  state: SerializedGameState;
  views: number;
}

/**
 * The games columns that record which puzzle a game was launched as. The one
 * writer (persistence) and the one reader (`storedPuzzleRef`) live together,
 * so a new puzzle kind cannot reach one and miss the other.
 */
export const storedPuzzleColumns = (
  puzzle: PuzzleRef | undefined,
): { puzzleId?: string; puzzleGameId?: string; puzzlePly?: number } => {
  if (!puzzle) return {};
  if (puzzle.kind === "saved") return { puzzleId: puzzle.puzzleId };
  return { puzzleGameId: puzzle.gameId, puzzlePly: puzzle.ply };
};

const storedPuzzleRef = (row: {
  puzzleId: string | null;
  puzzleGameId: string | null;
  puzzlePly: number | null;
}): PuzzleRef | undefined => {
  if (row.puzzleId !== null) return { kind: "saved", puzzleId: row.puzzleId };
  if (row.puzzleGameId !== null && row.puzzlePly !== null) {
    return { kind: "game", gameId: row.puzzleGameId, ply: row.puzzlePly };
  }
  return undefined;
};

export interface ReplayGameRow {
  gameId: string;
  puzzleId: string | null;
  puzzleGameId: string | null;
  puzzlePly: number | null;
  variant: string;
  timeControl: string;
  rated: boolean;
  matchType: string;
  boardWidth: number;
  boardHeight: number;
  startedAt: Date;
  views: number;
  movesCount: number;
  /** Null on rows written before a rematch chain was recorded at all. */
  seriesId: string | null;
  rematchNumber: number | null;
}

/** The game_details columns a replay reads (fetchReplayDetails). */
export interface ReplayDetailsRow {
  gameId: string;
  configParameters: unknown;
  moves: unknown;
  clocks: unknown;
  resignCause: string | null;
}

/** The game_players columns a replay reads (fetchReplayPlayers). */
export interface ReplayPlayerRow {
  gameId: string;
  playerOrder: number;
  playerRole: string;
  playerConfigType: string;
  displayName: string;
  ratingAtStart: number | null;
  pawnColor: string | null;
  catSkin: string | null;
  dogSkin: string | null;
  mouseSkin: string | null;
  elephantSkin: string | null;
  homeSkin: string | null;
  outcomeRank: number;
  outcomeReason: string;
}

/**
 * The stored resign cause on a resignation result. A game stored before
 * 2026-11-02 has none (NULL), and so does any other ending; a value this
 * build does not know is dropped rather than shown.
 */
const withStoredResignCause = (
  result: GameResult,
  stored: string | null | undefined,
): GameResult => {
  const cause = RESIGN_CAUSES.find((known) => known === stored);
  return result.reason === "resignation" && cause
    ? { ...result, resignCause: cause }
    : result;
};

/**
 * game_details.clocks, or null when this game has none: every game stored
 * before clocks were recorded, and (logged) a value that does not fit its moves.
 */
const resolveStoredClocks = (
  gameId: string,
  stored: unknown,
  moveCount: number,
): StoredGameClocks | null => {
  if (stored == null) {
    return null;
  }
  const parsed = storedGameClocksSchema.safeParse(stored);
  if (!parsed.success || parsed.data.afterMove.length !== moveCount) {
    console.error(`Game ${gameId} has unreadable clocks; showing none`, {
      moveCount,
      error: parsed.success ? "move count mismatch" : parsed.error.message,
    });
    return null;
  }
  return parsed.data;
};

/** A stored player's colour and pawns; "default" where none was recorded. */
export const storedAppearance = (
  player: Pick<
    ReplayPlayerRow,
    | "pawnColor"
    | "catSkin"
    | "dogSkin"
    | "mouseSkin"
    | "elephantSkin"
    | "homeSkin"
  >,
): Required<PlayerAppearance> => ({
  pawnColor: player.pawnColor ?? "default",
  dogSkin: player.dogSkin ?? "default",
  catSkin: player.catSkin ?? "default",
  mouseSkin: player.mouseSkin ?? "default",
  elephantSkin: player.elephantSkin ?? "default",
  homeSkin: player.homeSkin ?? "default",
});

/** The configuration a stored game was played with. Touches no tables. */
export const storedGameConfig = (
  game: Pick<
    ReplayGameRow,
    | "gameId"
    | "variant"
    | "timeControl"
    | "rated"
    | "boardWidth"
    | "boardHeight"
  >,
  details: Pick<ReplayDetailsRow, "configParameters"> | undefined,
): GameConfiguration => {
  const storedParameters = details?.configParameters as
    | { randomStart?: boolean }
    | undefined;
  return {
    variant: parseStoredVariant(game.variant),
    randomStart: storedParameters?.randomStart ?? false,
    timeControl: resolveTimeControl(
      game.timeControl,
      details?.configParameters,
    ),
    rated: game.rated,
    boardWidth: game.boardWidth,
    boardHeight: game.boardHeight,
    variantConfig: resolveVariantConfig(details?.configParameters, game.gameId),
  };
};

/** Pure assembly: replays the moves and shapes the response. Touches no tables. */
export const assembleReplayGame = (
  game: ReplayGameRow,
  details: ReplayDetailsRow | undefined,
  players: ReplayPlayerRow[],
  seriesStandings: SeriesStandingRow[],
): ReplayGameData => {
  const result = resolveResultFromPlayers(players);
  const matchScore = resolveReplayMatchScore(game, players, seriesStandings);

  const config = storedGameConfig(game, details);

  const startTimestamp = game.startedAt.getTime();
  const moves = Array.isArray(details?.moves) ? details.moves : [];
  // Stored-history mode: 20 rows written before the no-return rule applied
  // within a move hold a backtrack, and replaying them under today's rules would
  // strand every one of them (measured 2026-08-09). A reader shows what
  // happened; it does not re-adjudicate it.
  let replayState = new GameState(config, startTimestamp, {
    allowStoredHistoryBacktracks: true,
  });
  try {
    moves.forEach((notation, index) => {
      const move = moveFromStandardNotation(
        String(notation),
        config.boardHeight,
      );
      // The acting player comes from the replay state itself, not move-index
      // parity: custom-setup games have an authored turn, so half the puzzles
      // start with player 2. GameState seeds `turn` from variantConfig.turn.
      const playerId = replayState.turn;
      replayState = replayState.applyGameAction({
        kind: "move",
        move,
        playerId,
        timestamp: startTimestamp + index,
      });
    });
  } catch (error) {
    console.error(
      `Failed to replay game ${game.gameId} (variant: ${game.variant}):`,
      error,
    );
    console.error(`Moves: ${JSON.stringify(moves)}`);
    console.error(`Initial state: ${JSON.stringify(config.variantConfig)}`);
    throw error;
  }

  if (result) {
    replayState.status = "finished";
    replayState.result = withStoredResignCause(result, details?.resignCause);
  }

  const clocks = resolveStoredClocks(
    game.gameId,
    details?.clocks,
    moves.length,
  );
  const history = moves.map((notation, index) => ({
    index: index + 1,
    notation: String(notation),
    timeLeftSeconds: clocks?.afterMove[index] ?? null,
  }));

  const serialized: SerializedGameState = {
    status: replayState.status,
    result: replayState.result,
    turn: replayState.turn,
    moveCount: replayState.moveCount,
    // The replay above runs on made-up timestamps, so its own clock is
    // meaningless; only the recorded one is shown.
    timeLeft: clocks ? { 1: clocks.final[0], 2: clocks.final[1] } : null,
    lastMoveTime: replayState.lastMoveTime,
    pawns: clonePawns(replayState.pawns),
    walls: replayState.grid.getWalls(),
    initialState: replayState.getInitialState(),
    history,
    config,
  };

  const orderedPlayers = [...players].sort((a, b) => {
    if (a.playerRole === b.playerRole) {
      return a.playerOrder - b.playerOrder;
    }
    return a.playerRole === "host" ? -1 : 1;
  });

  const matchStatus: GameSnapshot = {
    id: game.gameId,
    puzzle: storedPuzzleRef(game),
    status: "completed",
    config,
    matchType: game.matchType as GameSnapshot["matchType"],
    createdAt: startTimestamp,
    updatedAt: startTimestamp,
    players: orderedPlayers.map((player) => ({
      role: player.playerRole as "host" | "joiner",
      playerId: player.playerOrder as PlayerId,
      displayName: player.displayName,
      connected: false,
      ready: true,
      configType: player.playerConfigType === "bot" ? "bot" : "human",
      appearance: storedAppearance(player),
      elo: player.ratingAtStart ?? undefined,
    })),
    matchScore,
  };

  return {
    matchStatus,
    state: serialized,
    views: game.views,
  };
};
