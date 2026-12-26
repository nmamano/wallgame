/**
 * Which finished games can be the daily video, and where each one turns.
 *
 * Board task e8d26610. Pure functions only: no database, no engine, no
 * network. `pick-daily-candidates.ts` feeds them stored rows; the tests feed
 * them fixtures.
 *
 * ELIGIBILITY (Nil, 2026-10-25; members in since 2026-11-01). Every seat must
 * be a guest, a signed-in member (Nil, ask d3c35245: "Yes, ALL games, no
 * names") or an official bot. A bot that is not official takes the whole game
 * out. Every variant is in. A member other than Nil is never named: the
 * report calls the seat by its colour (memberSeatName).
 * BOT VS BOT IS IN (Nil, 2026-11-22, ask b2516a83: "bot vs bot is fine";
 * it ends his 2026-10-26 rule that a seat must be human), except when a
 * seat is one of BOT_VS_BOT_OUT. Human vs human is in, like human vs bot
 * (human vs Easy Bot too).
 * Puzzle attempts are out: they start from an authored position and are a
 * solve, not a game. Fewer than MIN_PLIES moves is out: see the constant.
 *
 * THE SIGNAL IS THE RACE A VIEWER CAN SEE (Nil, 2026-10-26: the engine's
 * swings put the effects on moves no human would notice). Each player's
 * distance is the shortest walk, through today's walls, of any of their
 * hunters to its target, read from the variant's capture relations: a cat to
 * the opponent's mouse in Standard, a cat to its own home in Classic, both
 * hunters in Animal Cycle. The RACE from one side is the opponent's distance
 * minus that side's own. A JUMP is the change in the mover's race across one
 * move, so a wall that makes the opponent walk around it scores high, and so
 * does a mover who walls in their own hunter (negative).
 *
 * A turn has two actions, and one step of a pawn changes each relation that
 * names the pawn, as hunter or as target, by at most 1. So a move with no
 * wall changes the race by at most 2 x (the most relations any one pawn is
 * in): 2 in Standard, Classic and Survival, where every ordinary advance
 * scores +2, and 4 in Animal Cycle, where each pawn hunts and is hunted. Only
 * a jump above that bound is a pick (minJumpFor), or the effects would land on
 * ordinary moves again.
 *
 * The engine's evaluation (swingsOf below) is kept as a debug column only.
 */
import { classifyPastGamePlayer } from "../../server/db/past-game-player-kind";
import { resolveResultFromPlayers } from "../../server/db/replay-match-score";
import { botCapabilityVariant } from "../../shared/domain/bot-capability";
import type {
  Cell,
  GameResult,
  PawnType,
  PlayerId,
  Variant,
  WallPosition,
} from "../../shared/domain/game-types";
import { boardPawns } from "../../shared/domain/pawns";
import { siteMoveNumber } from "./site-move.mjs";
import {
  cellFromStandardNotation,
  cellToStandardNotation,
  moveFromStandardNotation,
  wallToStandardNotation,
} from "../../shared/domain/standard-notation";
import type { ConfigFile } from "../../official-custom-bot-client/src/config-schema";
import {
  other,
  raceFor,
  raceFromWalks,
  walksOn,
  type PawnRef,
  type RaceDistances,
  type ReplayedGame,
} from "./race-replay";

/** Nil's user id on wallgame.io (users.user_id, display name "nil"). */
export const NIL_USER_ID = 1;

/**
 * A game needs at least this many plies (one ply = one player's full turn).
 * Ten plies is five turns each: below that, a stored game is almost always an
 * early resignation or a misclick, and there is too little play for a swing to
 * mean anything or for a short video to tell a story.
 */
export const MIN_PLIES = 10;

/**
 * Endings that take a game out (Wall Game PM, 2026-10-26): a game won on the
 * clock has no turning point on the board to show. Abandonment cannot be
 * listed: the server ends an abandoned game with resignGame
 * (applyAbandonToSession in server/games/store.ts), so it is stored as
 * "resignation", the same as a real one.
 */
export const EXCLUDED_ENDINGS: readonly string[] = ["timeout"];

/** How many picks (effect plies) each candidate reports. */
export const PICKS_PER_GAME = 3;

/** One row of game_players, joined with built_in_bots.is_official. */
export interface StoredSeat {
  playerOrder: number;
  playerConfigType: string;
  displayName: string;
  userId: number | null;
  botId: string | null;
  /** NULL when the seat has no bot. */
  botIsOfficial: boolean | null;
  outcomeRank: number;
  outcomeReason: string;
  /** game_players.rating_at_start; NULL for a custom bot (and old rows). */
  ratingAtStart: number | null;
}

export interface StoredGameSummary {
  gameId: string;
  variant: string;
  boardWidth: number;
  boardHeight: number;
  movesCount: number;
  puzzleId: string | null;
  /** games.puzzle_game_id: the game whose position this attempt was played
   * from (a daily video's puzzle), or null. */
  puzzleGameId: string | null;
  /** games.rated: the game moved ratings. */
  rated: boolean;
  seats: StoredSeat[];
}

export type SeatKind = "guest" | "nil" | "member" | "official bot";

/**
 * The official bots that keep a bot-vs-bot game out (Wall Game Director,
 * 2026-11-22, C81, on Nil's yes): the weakest bot and the puzzle bot make
 * no game worth a video against another bot. Against a human they stay in.
 * By the bot-client config's botId (Easy Bot is dw-beginner, PuzzleBot
 * dw-puzzle in official-custom-bot-client/transformer.prod.config.json),
 * not by display name: a renamed bot stays out (VR1, review 177 N1). The
 * server stores a seat's bot as "clientId:botId" (custom-bot-store.ts).
 */
export const BOT_VS_BOT_OUT: readonly string[] = ["dw-beginner", "dw-puzzle"];

/** The bot-client config's botId of a seat's stored "clientId:botId". */
const configBotId = (seat: StoredSeat): string | null =>
  seat.botId === null ? null : (seat.botId.split(":").at(-1) ?? null);

export type SeatVerdict =
  | { ok: true; kind: SeatKind }
  | { ok: false; reason: string };

export type GameVerdict =
  | {
      eligible: true;
      seatKinds: SeatKind[];
      /** The stored result, as the replay page reads it; it has a winner. */
      result: GameResult & { winner: PlayerId };
    }
  | { eligible: false; reason: string };

/**
 * Classifies one seat. Guest, member and bot come from the Past Games
 * classifier, so the two surfaces cannot disagree about what a guest is.
 */
export const classifySeat = (seat: StoredSeat): SeatVerdict => {
  const kind = classifyPastGamePlayer(
    seat.playerConfigType,
    seat.userId,
    seat.displayName,
  );
  if (kind === "guest") return { ok: true, kind: "guest" };
  // Who has left does not appear in a new video.
  if (kind === "deleted") return { ok: false, reason: "deleted account" };
  if (kind === "member") {
    return { ok: true, kind: seat.userId === NIL_USER_ID ? "nil" : "member" };
  }
  return seat.botIsOfficial === true
    ? { ok: true, kind: "official bot" }
    : { ok: false, reason: `non-official bot seat (${seat.botId ?? "no id"})` };
};

export const gameEligibility = (game: StoredGameSummary): GameVerdict => {
  // A puzzle attempt, saved or from a game position (/go/<n>), is solo
  // practice from someone else's position, not a game to tell.
  if (game.puzzleId !== null || game.puzzleGameId !== null) {
    return { eligible: false, reason: "puzzle attempt" };
  }
  if (game.movesCount < MIN_PLIES) {
    return {
      eligible: false,
      reason: `${game.movesCount} plies, below ${MIN_PLIES}`,
    };
  }
  const ending = game.seats.find((s) =>
    EXCLUDED_ENDINGS.includes(s.outcomeReason),
  );
  if (ending) {
    return { eligible: false, reason: `ended by ${ending.outcomeReason}` };
  }
  // The stored result, not today's rules: before 2026-09-01 a capture by the
  // first mover was a draw when the other cat could catch on its next move
  // (the one-move rule). A replay under today's rules calls that a win.
  const result = resolveResultFromPlayers(game.seats);
  if (!result?.winner) {
    return {
      eligible: false,
      reason: `no winner (${result?.reason ?? "no result"})`,
    };
  }
  if (game.seats.length !== 2) {
    return { eligible: false, reason: `${game.seats.length} seats, not 2` };
  }
  const seatKinds: SeatKind[] = [];
  for (const seat of [...game.seats].sort(
    (a, b) => a.playerOrder - b.playerOrder,
  )) {
    const verdict = classifySeat(seat);
    if (!verdict.ok) return { eligible: false, reason: verdict.reason };
    seatKinds.push(verdict.kind);
  }
  if (seatKinds.every((kind) => kind === "official bot")) {
    const out = game.seats.find((s) =>
      BOT_VS_BOT_OUT.includes(configBotId(s) ?? ""),
    );
    if (out) {
      return { eligible: false, reason: `bot vs bot with ${out.displayName}` };
    }
  }
  return {
    eligible: true,
    seatKinds,
    result: { winner: result.winner, reason: result.reason },
  };
};

/**
 * gameEligibility with one more term, for the by-hand report of Nil's own
 * games (--nil-seat; Nil, 2026-10-31): a game with no Nil seat is out.
 */
export const nilGameEligibility = (game: StoredGameSummary): GameVerdict => {
  const verdict = gameEligibility(game);
  if (!verdict.eligible || verdict.seatKinds.includes("nil")) return verdict;
  return { eligible: false, reason: "no Nil seat" };
};

/**
 * The name a report gives a member's seat (Nil, 2026-11-01: "no names"): its
 * colour in the daily look (dailySeatColors), so a video and its facts agree.
 */
export const memberSeatName = (color: "red" | "blue"): string =>
  color === "red" ? "Red player" : "Blue player";

/* ------------------------------------------------- engine (debug column) -- */

/*
 * The evaluation bar's number: the MCTS root value the BGS engine returns, in
 * [-1, +1], from player 1's side (bgs_session.cpp negates it when player 2 is
 * to move). A swing is the change in the mover's win chance (value + 1) / 2
 * across one move. Only `--engine` runs read it.
 */

/**
 * The engine command the evaluation bar uses for a stored game of this shape,
 * read from the bot-client config the way `findEvalBot`
 * (server/games/custom-bot-store.ts) matches a connected bot: the first
 * official analysis bot with placement "opponent" whose declared range covers
 * the board. Null means
 * the site shows no bar for this game (Survival, or an unsupported size).
 */
export const evalBarEngineFor = (
  config: ConfigFile,
  variant: Variant,
  boardWidth: number,
  boardHeight: number,
): { botId: string; command: string } | null => {
  if (variant === "survival") return null;
  const rules = botCapabilityVariant(variant, false);
  for (const bot of config.bots) {
    // The server's isAnalysisBot is official && analysis, and a config bot is
    // official unless it says `official: false` (custom-bot-store.ts:193).
    if (bot.analysis !== true || bot.official === false) continue;
    if ((bot.placement ?? "opponent") !== "opponent") continue;
    const range = bot.variants[rules];
    if (!range) continue;
    if (boardWidth < range.boardWidth.min || boardWidth > range.boardWidth.max)
      continue;
    if (
      boardHeight < range.boardHeight.min ||
      boardHeight > range.boardHeight.max
    )
      continue;
    const command = config.engineCommands[bot.botId];
    if (!command) continue;
    return { botId: bot.botId, command };
  }
  return null;
};

/** Win chance in [0, 1] for `side`, from an evaluation-bar value. */
export const winChance = (evaluationP1: number, side: PlayerId): number => {
  const clamped = Math.max(-1, Math.min(1, evaluationP1));
  const forSide = side === 1 ? clamped : -clamped;
  return (forSide + 1) / 2;
};

export interface Swing {
  /** 0-based index into the stored move list. */
  ply: number;
  /** ply + 1. Not the site's move number: see siteMove. */
  moveNumber: number;
  mover: PlayerId;
  notation: string;
  evaluationBeforeP1: number;
  evaluationAfterP1: number;
  /** The mover's win chance before and after the move, in [0, 1]. */
  moverBefore: number;
  moverAfter: number;
  /** moverAfter - moverBefore: negative is a blunder, positive a good move. */
  delta: number;
  size: number;
}

/**
 * Every move's swing, largest first. `evaluationsP1[k]` scores the position
 * before move k, so it has one more entry than `moves`; `movers[k]` is the
 * player who made move k.
 */
export const swingsOf = (
  evaluationsP1: number[],
  moves: string[],
  movers: PlayerId[],
): Swing[] => {
  if (evaluationsP1.length !== moves.length + 1) {
    throw new Error(
      `need ${moves.length + 1} evaluations for ${moves.length} moves, got ${evaluationsP1.length}`,
    );
  }
  if (movers.length !== moves.length) {
    throw new Error(`need ${moves.length} movers, got ${movers.length}`);
  }
  const swings = moves.map((notation, ply): Swing => {
    const mover = movers[ply];
    const moverBefore = winChance(evaluationsP1[ply], mover);
    const moverAfter = winChance(evaluationsP1[ply + 1], mover);
    const delta = moverAfter - moverBefore;
    return {
      ply,
      moveNumber: ply + 1,
      mover,
      notation,
      evaluationBeforeP1: evaluationsP1[ply],
      evaluationAfterP1: evaluationsP1[ply + 1],
      moverBefore,
      moverAfter,
      delta,
      size: Math.abs(delta),
    };
  });
  // Earlier move first on a tie, so the order never depends on the sort.
  return swings.sort((a, b) => b.size - a.size || a.ply - b.ply);
};

/* ------------------------------------------------------------- distances -- */

// The race itself (each player's walk, the hunts, the replay) is in
// race-replay.ts, which the renderer and the storyboard import too.

export interface DistanceJump {
  /** 0-based index into the stored move list. */
  ply: number;
  /** ply + 1. Not the site's move number: see siteMove. */
  moveNumber: number;
  mover: PlayerId;
  notation: string;
  /** The mover's own walk and the opponent's walk, before and after. */
  ownBefore: number | null;
  ownAfter: number | null;
  opponentBefore: number | null;
  opponentAfter: number | null;
  /** Change in the mover's race: positive helps the mover. */
  jump: number;
  size: number;
}

/** Every move's jump, in move order. `distances` has one more entry. */
export const jumpsOf = (
  distances: RaceDistances[],
  moves: string[],
  movers: PlayerId[],
): DistanceJump[] => {
  if (distances.length !== moves.length + 1 || movers.length !== moves.length) {
    throw new Error(
      `need ${moves.length + 1} distances and ${moves.length} movers, got ${distances.length} and ${movers.length}`,
    );
  }
  return moves.map((notation, ply): DistanceJump => {
    const mover = movers[ply];
    const before = distances[ply];
    const after = distances[ply + 1];
    const jump = raceFor(after, mover) - raceFor(before, mover);
    return {
      ply,
      moveNumber: ply + 1,
      mover,
      notation,
      ownBefore: before[mover],
      ownAfter: after[mover],
      opponentBefore: before[other(mover)],
      opponentAfter: after[other(mover)],
      jump,
      size: Math.abs(jump),
    };
  });
};

/**
 * The effect plies: the largest jumps of at least `minJump`, at most
 * PICKS_PER_GAME, never two next to each other (a wall and the reply that
 * walks around it are one moment). Largest first; earlier first on a tie.
 */
export const pickJumps = (
  jumps: DistanceJump[],
  minJump: number,
): DistanceJump[] => {
  const picks: DistanceJump[] = [];
  const ordered = jumps
    .filter((j) => j.size >= minJump)
    .sort((a, b) => b.size - a.size || a.ply - b.ply);
  for (const jump of ordered) {
    if (picks.length === PICKS_PER_GAME) break;
    if (picks.some((p) => Math.abs(p.ply - jump.ply) <= 1)) continue;
    picks.push(jump);
  }
  return picks;
};

/** A pick with its board facts and plain line; what the CLI writes in `picks`. */
export type PickedJump = DistanceJump & PlyBoard & { description: string };

/** Wall actions in one move's notation (">e4" or "^e4", see standard-notation.ts). */
const wallCount = (notation: string): number =>
  notation.split(".").filter((a) => a.startsWith(">") || a.startsWith("^"))
    .length;

const squares = (n: number) => `${n} extra square${n === 1 ? "" : "s"}`;

/**
 * What a viewer sees at a pick, in one plain line, for the crew to turn into
 * a caption (Wall Game PM, 2026-10-26). `names` maps each player to the name
 * on their seat. It tells the larger of the two walk changes: the opponent's
 * (a wall in their way, or a step that brings them closer) or the mover's own.
 */
export const describeJump = (
  pick: DistanceJump,
  names: Record<PlayerId, string>,
): string => {
  const mover = names[pick.mover];
  const opponent = names[other(pick.mover)];
  const walls = wallCount(pick.notation);
  const by = walls === 0 ? "move" : walls === 1 ? "wall" : "walls";
  const verb = walls > 1 ? "make" : "makes";
  const opponentChange = (pick.opponentAfter ?? 0) - (pick.opponentBefore ?? 0);
  const ownChange = (pick.ownAfter ?? 0) - (pick.ownBefore ?? 0);
  if (Math.abs(opponentChange) >= Math.abs(ownChange)) {
    return opponentChange > 0
      ? `${mover}'s ${by} ${verb} ${opponent} walk ${squares(opponentChange)} (${pick.opponentBefore} to ${pick.opponentAfter}).`
      : `${mover}'s ${by} ${verb} ${opponent}'s walk ${-opponentChange} square${opponentChange === -1 ? "" : "s"} shorter (${pick.opponentBefore} to ${pick.opponentAfter}).`;
  }
  return ownChange > 0
    ? `${mover}'s own ${by} ${verb} ${mover} walk ${squares(ownChange)} (${pick.ownBefore} to ${pick.ownAfter}).`
    : `${mover}'s ${by} cuts ${mover}'s own walk by ${-ownChange} (${pick.ownBefore} to ${pick.ownAfter}).`;
};

/* ------------------------------------------------- what to zoom at -- */

/*
 * WHERE THE MOMENT IS ON THE BOARD (Wall Game PM, 2026-10-26: the zoom aimed
 * at the wrong one of two walls). A move can put down two walls, and often
 * only one of them is in the hunter's way. So each wall of the ply is measured
 * ALONE: the position after the ply (pawns where they end), with the walls of
 * before the ply plus only that wall, against the same position with none of
 * the ply's walls. The wall whose own change is the largest and makes the
 * whole change of all the ply's walls is the cause. When no single wall does
 * that, the walls work only together, and all of them are the cause (a move
 * has at most two actions, so that is both walls). When no wall adds
 * anything, no wall is the cause: the pawns make the moment.
 */

/** One wall put down on a ply. */
export interface PlacedWall {
  /** Standard notation: ">e4" is right of e4, "^e4" is above e4. */
  notation: string;
  /** The two cells the wall separates, in standard notation. */
  between: [string, string];
  /** The change this wall makes alone, in the measure of the moment. */
  alone: number;
  /** A wall the zoom aims at. */
  cause: boolean;
}

/** Where one pawn stands before and after a ply, in standard notation. */
export interface PawnPlace {
  player: PlayerId;
  type: PawnType;
  before: string;
  after: string;
}

/** The board facts of one ply, for the zoom and the director. */
export interface PlyBoard {
  /** Every pawn on the board, in the board's own order. */
  pawns: PawnPlace[];
  /** The walls put down on the ply, in notation order; [] for none. */
  walls: PlacedWall[];
  /** The change all the ply's walls make together. */
  wallsChange: number;
  /** True when no single wall makes the whole wallsChange. */
  together: boolean;
}

const wallSides = (wall: WallPosition): [Cell, Cell] => {
  const [r, c] = wall.cell;
  return wall.orientation === "vertical"
    ? [
        [r, c],
        [r, c + 1],
      ]
    : [
        [r - 1, c],
        [r, c],
      ];
};

/** Every pawn before and after `ply`. */
const pawnsOn = (replay: ReplayedGame, ply: number): PawnPlace[] => {
  const before = replay.states[ply];
  const after = boardPawns(replay.states[ply + 1].pawns);
  const cell = (c: Cell) =>
    cellToStandardNotation(c, before.config.boardHeight);
  return boardPawns(before.pawns).map((pawn, i) => ({
    player: pawn.playerId,
    type: pawn.type,
    before: cell(pawn.cell),
    after: cell(after[i].cell),
  }));
};

/**
 * The board facts of `ply`. `measure` turns each hunt's walk (huntsFor order)
 * into the number the moment is about, larger = more of the moment.
 */
const plyBoardOf = (
  replay: ReplayedGame,
  ply: number,
  notation: string,
  measure: (walks: number[]) => number,
): PlyBoard => {
  const before = replay.states[ply];
  const after = replay.states[ply + 1];
  const height = before.config.boardHeight;
  const cell = (c: Cell) => cellToStandardNotation(c, height);
  const placed: WallPosition[] = moveFromStandardNotation(
    notation,
    height,
  ).actions.flatMap((a) =>
    a.type === "wall" && a.wallOrientation
      ? [{ cell: a.target, orientation: a.wallOrientation }]
      : [],
  );
  const measureWith = (walls: WallPosition[]) => {
    const grid = before.grid.clone();
    for (const wall of walls) grid.addWall(wall);
    return measure(walksOn(replay.tracks, grid, after.pawns));
  };
  const none = measureWith([]);
  const alone = placed.map((wall) => measureWith([wall]) - none);
  const wallsChange = placed.length === 0 ? 0 : measureWith(placed) - none;
  const best = Math.max(0, ...alone);
  const together = placed.length > 1 && best < wallsChange;
  // When no wall adds anything, best is 0 and the pawns make the moment.
  const cause = alone.map(
    (change) => together || (best > 0 && change === best),
  );
  return {
    pawns: pawnsOn(replay, ply),
    walls: placed.map((wall, i) => ({
      notation: wallToStandardNotation(wall, height),
      between: wallSides(wall).map(cell) as [string, string],
      alone: alone[i],
      cause: cause[i],
    })),
    wallsChange,
    together,
  };
};

/**
 * The board facts of a pick. The measure is the mover's race, turned so that
 * the jump's own direction counts up: for a wall the mover puts in their own
 * hunter's way (a negative jump), the cause is that wall.
 */
export const pickBoard = (replay: ReplayedGame, pick: DistanceJump): PlyBoard =>
  plyBoardOf(
    replay,
    pick.ply,
    pick.notation,
    (walks) =>
      Math.sign(pick.jump) *
      raceFor(raceFromWalks(replay.tracks, walks), pick.mover),
  );

/* ----------------------------------------------------------- close calls -- */

/*
 * A CLOSE CALL (Nil, 2026-10-26: the mouse looks scared, a wall lands with
 * the FAAAH, then the mouse laughs) is three moves on one hunt whose target is
 * an animal: DANGER, a move after which the hunter is DANGER_WALK or fewer
 * squares away, so it can reach the prey on its next turn (two steps); SAVE,
 * within the next two moves, a move by the prey's owner that pushes the walk
 * up by SAVE_JUMP or more; RELIEF, the hunter's reply, after which the walk is
 * still above DANGER_WALK. Classic has no close call: its cats run to a home,
 * and a home has no face to be scared with.
 */

/** A hunter this close reaches its prey on its next turn (two steps). */
export const DANGER_WALK = 2;

/**
 * One move changes one hunt's walk by at most 2 without a wall: the mover
 * owns one of the two pawns and moves it at most two steps. So a rise of 3 or
 * more is a wall, the FAAAH moment.
 */
export const SAVE_JUMP = 3;

/** How many close calls each candidate reports. */
export const BEATS_PER_GAME = 3;

export interface BeatMoment {
  ply: number;
  moveNumber: number;
  notation: string;
  /** The hunt's walk after this ply. */
  walk: number;
  /** Both pawns after this ply, in standard notation. */
  hunterCell: string;
  preyCell: string;
  /** Every pawn before and after this ply. */
  pawns: PawnPlace[];
}

export interface CloseCall {
  hunter: PawnRef;
  prey: PawnRef;
  danger: BeatMoment;
  /**
   * `walk` is after the save; the walk before it is the danger-side value.
   * The walls are measured on this hunt's walk.
   */
  save: BeatMoment & PlyBoard & { walkBefore: number };
  relief: BeatMoment;
  /** save.walk - save.walkBefore. */
  size: number;
}

/** One hunt's moment at `ply`: its walk and both pawns after the ply. */
const beatMoment = (
  replay: ReplayedGame,
  moves: string[],
  track: ReplayedGame["tracks"][number],
  ply: number,
): BeatMoment => ({
  ply,
  moveNumber: ply + 1,
  notation: moves[ply],
  walk: track.walks[ply + 1],
  hunterCell: track.hunterCells[ply + 1],
  preyCell: track.targetCells[ply + 1],
  pawns: pawnsOn(replay, ply),
});

/**
 * Every close call in a game, largest save first; later ones that share a
 * ply with an earlier pick are dropped, and at most BEATS_PER_GAME remain.
 */
export const closeCallsOf = (
  replay: ReplayedGame,
  moves: string[],
): CloseCall[] => {
  const found: CloseCall[] = [];
  replay.tracks.forEach((track, hunt) => {
    if (track.target.type === "home") return;
    const moment = (ply: number) => beatMoment(replay, moves, track, ply);
    for (let danger = 0; danger < moves.length; danger++) {
      const close = track.walks[danger + 1];
      if (close === 0 || close > DANGER_WALK) continue;
      if (track.walks[danger] <= DANGER_WALK) continue;
      for (const save of [danger + 1, danger + 2]) {
        if (save >= moves.length - 1) break;
        // Still close when the save comes; a capture ends the game instead.
        if (track.walks[save] > DANGER_WALK) break;
        if (replay.movers[save] !== track.target.player) continue;
        const rise = track.walks[save + 1] - track.walks[save];
        if (rise < SAVE_JUMP) break;
        if (track.walks[save + 2] <= DANGER_WALK) break;
        found.push({
          hunter: track.hunter,
          prey: track.target,
          danger: moment(danger),
          save: {
            ...moment(save),
            ...plyBoardOf(replay, save, moves[save], (walks) => walks[hunt]),
            walkBefore: track.walks[save],
          },
          relief: moment(save + 1),
          size: rise,
        });
        break;
      }
    }
  });
  const kept: CloseCall[] = [];
  for (const call of found.sort(
    (a, b) => b.size - a.size || a.danger.ply - b.danger.ply,
  )) {
    if (kept.length === BEATS_PER_GAME) break;
    const plies = (c: CloseCall) => [c.danger.ply, c.save.ply, c.relief.ply];
    if (kept.some((k) => plies(k).some((p) => plies(call).includes(p))))
      continue;
    kept.push(call);
  }
  return kept;
};

/** One plain line for the crew: who nearly caught whom, and the wall. */
export const describeCloseCall = (
  call: CloseCall,
  names: Record<PlayerId, string>,
): string => {
  const squaresAway = (n: number) => `${n} square${n === 1 ? "" : "s"}`;
  const walls = wallCount(call.save.notation);
  const wall = walls === 1 ? "A wall makes" : "Walls make";
  return (
    `${names[call.hunter.player]}'s ${call.hunter.type} gets ${squaresAway(call.danger.walk)} from ${names[call.prey.player]}'s ${call.prey.type}. ` +
    `${wall} it walk ${call.save.walk} (move ${siteMoveNumber(call.save.ply)}), and the ${call.prey.type} is safe.`
  );
};

/** A close call with its plain line; what the CLI writes in `beats`. */
export type DescribedCloseCall = CloseCall & { description: string };

/* -------------------------------------------------------------- escapes -- */

/*
 * An ESCAPE (Nil, review of d525aea6, 2026-10-26: he saw at once the mouse
 * that stepped away from the cat, and the facts did not list it) is a move by
 * the prey's owner that moves the prey itself, with or without a wall, when
 * the hunter is next to it (walk 1), and after which the walk is ESCAPE_WALK
 * or more. Unlike a close call's save, the hunter's reply can come close
 * again: the prey still ran on that move. A prey that runs from 2 to 4 with
 * two plain steps is no escape (Wall Game Director, 2026-10-26: "2 -> 4 by
 * plain steps is noise"), and a chase gives one escape, its largest.
 */

/** The hunter's walk after an escape: two of its turns away at least. */
export const ESCAPE_WALK = 4;

/**
 * A chase ends when the hunter falls behind more than this: from 6 it needs
 * two moves of two steps to come within DANGER_WALK again.
 */
export const CHASE_WALK = 6;

/** How many escapes each candidate reports. */
export const ESCAPES_PER_GAME = 3;

export type Escape = BeatMoment & {
  hunter: PawnRef;
  prey: PawnRef;
  /** The hunt's walk before the escape; `walk` is after it. */
  walkBefore: number;
  /** The prey's cell before the escape; `preyCell` is after it. */
  preyFrom: string;
  /** walk - walkBefore. */
  size: number;
};

/**
 * The chase of each position of one hunt (walks[k] is after k plies): a new
 * chase starts at each position where the walk is above CHASE_WALK. Two
 * plies are in one chase when the walk stays at CHASE_WALK or less between
 * them.
 */
export const chasesOf = (walks: number[]): number[] => {
  let chase = 0;
  return walks.map((walk) => (walk > CHASE_WALK ? ++chase : chase));
};

/**
 * Every escape in a game, one per chase (the largest, then the earlier),
 * largest first, then earlier. A save ply of one of `calls` is not also an
 * escape: the close call already tells that move.
 */
export const escapesOf = (
  replay: ReplayedGame,
  moves: string[],
  calls: CloseCall[],
): Escape[] => {
  const saves = new Set(calls.map((c) => c.save.ply));
  const byChase = new Map<string, Escape>();
  replay.tracks.forEach((track, hunt) => {
    if (track.target.type === "home") return;
    const chases = chasesOf(track.walks);
    for (let ply = 0; ply < moves.length; ply++) {
      if (track.walks[ply] !== 1) continue;
      if (track.walks[ply + 1] < ESCAPE_WALK) continue;
      // Only the prey's owner moves the prey.
      if (track.targetCells[ply] === track.targetCells[ply + 1]) continue;
      if (saves.has(ply)) continue;
      const escape: Escape = {
        ...beatMoment(replay, moves, track, ply),
        hunter: track.hunter,
        prey: track.target,
        walkBefore: 1,
        preyFrom: track.targetCells[ply],
        size: track.walks[ply + 1] - 1,
      };
      const key = `${hunt}:${chases[ply]}`;
      const kept = byChase.get(key);
      if (!kept || escape.size > kept.size) byChase.set(key, escape);
    }
  });
  return [...byChase.values()]
    .sort((a, b) => b.size - a.size || a.ply - b.ply)
    .slice(0, ESCAPES_PER_GAME);
};

/** One plain line for the crew: who ran from whom, and where to. */
export const describeEscape = (
  escape: Escape,
  names: Record<PlayerId, string>,
): string => {
  const walls = wallCount(escape.notation);
  const wall =
    walls === 0 ? "" : walls === 1 ? " and places a wall" : " and places walls";
  return (
    `${names[escape.hunter.player]}'s ${escape.hunter.type} is ${escape.walkBefore} square${escape.walkBefore === 1 ? "" : "s"} from ${names[escape.prey.player]}'s ${escape.prey.type}. ` +
    `The ${escape.prey.type} runs to ${escape.preyCell}${wall}, and the ${escape.hunter.type} must walk ${escape.walk} (move ${siteMoveNumber(escape.ply)}).`
  );
};

/** An escape with its plain line; what the CLI writes in `escapes`. */
export type DescribedEscape = Escape & { description: string };

export interface RankedCandidate {
  gameId: string;
  seats: { kind: SeatKind; name: string }[];
  beats: { size: number }[];
  picks: { size: number }[];
}

/**
 * How strong an official bot plays, by its display name (bots have no stored
 * rating). A game against a stronger bot ranks first (Nil, 2026-10-31: "clearly
 * better players" made his own game more interesting). A name not listed is 0,
 * and the report names it (unknownBotNames), so a renamed or new bot shows.
 */
export const BOT_STRENGTH: Readonly<Record<string, number>> = {
  "Superhuman Bot": 5,
  "Ruthless Bot": 4,
  "Hard Bot": 3,
  "Transformer Bot (experimental)": 3,
  "Deep Wallwars": 2,
  "Deep Wallwars Standard": 2,
  "Normal Bot": 1,
  "Medium Bot": 1,
  "Easy Bot": 0,
  PuzzleBot: 0,
};

/** The official-bot names of these candidates that BOT_STRENGTH lacks. */
export const unknownBotNames = (
  candidates: Pick<RankedCandidate, "seats">[],
): string[] =>
  [
    ...new Set(
      candidates.flatMap((c) =>
        c.seats
          .filter((s) => s.kind === "official bot" && !(s.name in BOT_STRENGTH))
          .map((s) => s.name),
      ),
    ),
  ].sort();

/** The strongest official bot seat of a game; 0 when it has none. */
export const opponentStrength = (c: Pick<RankedCandidate, "seats">): number =>
  Math.max(
    0,
    ...c.seats
      .filter((s) => s.kind === "official bot")
      .map((s) => BOT_STRENGTH[s.name] ?? 0),
  );

/**
 * The one-exit box (Director, 2026-10-31, C28 on 4pesMRqv and zAwG1175): a
 * human loses, and the cat catches the human's mouse on a cell with one open
 * side. A newcomer reads that as walls the human built round his own mouse,
 * with the cat walking in at the only gap. Such a game is no candidate.
 */
export const oneExitLoss = (
  replay: ReplayedGame,
  winner: PlayerId,
  seatKinds: SeatKind[],
  boardHeight: number,
): boolean => {
  const loser = other(winner);
  if (seatKinds[loser - 1] === "official bot") return false;
  const n = replay.states.length - 1;
  const grid = replay.states[n].grid;
  return replay.tracks.some(
    (t) =>
      t.walks[n] === 0 &&
      t.target.type === "mouse" &&
      t.target.player === loser &&
      grid.accessibleNeighbors(
        cellFromStandardNotation(t.targetCells[n], boardHeight),
      ).length === 1,
  );
};

/**
 * The strongest bot opponent first (opponentStrength; Wall Game PM, 2026-10-31).
 * Then a game with a close call first, by its largest save; then the largest pick,
 * the second and the third; then the game id. Every game with a close call
 * ranks above every game without one, however large its jumps (Wall Game PM,
 * 2026-10-26): the close call (scared, the FAAAH wall, the laugh) is the story
 * of the video, and a game without one has no payoff beat.
 */
export const rankCandidates = <T extends RankedCandidate>(
  candidates: T[],
): T[] =>
  [...candidates].sort((a, b) => {
    const strength = opponentStrength(b) - opponentStrength(a);
    if (strength !== 0) return strength;
    const beat = (b.beats[0]?.size ?? 0) - (a.beats[0]?.size ?? 0);
    if (beat !== 0) return beat;
    for (let i = 0; i < PICKS_PER_GAME; i++) {
      const diff = (b.picks[i]?.size ?? 0) - (a.picks[i]?.size ?? 0);
      if (diff !== 0) return diff;
    }
    return a.gameId < b.gameId ? -1 : a.gameId > b.gameId ? 1 : 0;
  });
