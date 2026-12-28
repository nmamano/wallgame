/**
 * What each move MEANS, from its facts (facts.ts): one label, a strength in
 * [0, 1], secondary tags, the hunt the story is about, and links between
 * moves (a blunder and its punish). Pure and deterministic: no model.
 *
 * Nil, 2026-10-29: the daily videos place memes where nothing happened. The
 * Director's blind test (same day) showed the gap is game MEANING: a cat 2
 * steps from its mouse is routine when the defender, with two actions, just
 * blocks. So every label that claims the game changed (threat, blunder,
 * turn, punish, trap-closes) needs the engine; the board alone gives only
 * what a viewer sees (detour, self-trap, escape, standoff, the capture).
 * One label set with the Director Rewriter's meme list (2026-10-29): a meme
 * goes only on a move whose label matches its line.
 *
 * KNOWN LIMITS. A label can read the NEXT move (a turn is a flip that the
 * reply keeps), so the labels of an unfinished game can change when one
 * more move is scored. The strength of an engine label saturates at a drop
 * of 0.5 in win chance, so several blunders can share strength 1: rank by
 * strength, then by drop, when picking moments.
 */
import type { PlayerId, Variant } from "../../../shared/domain/game-types";
import { minJumpFor, RISE_WALK, THREAT_WALK, type Hunt } from "../race-replay";
import { siteMove } from "../site-move.mjs";
import {
  CAPTURE_REACH,
  type DeepCheck,
  type Defence,
  type GameFacts,
  type HuntChange,
  type PlyFacts,
} from "./facts";

export const LABELS = [
  "capture",
  "home",
  "turn",
  "blunder",
  "punish",
  "trap-closes",
  "save",
  "escape",
  "box-in",
  "threat",
  "self-trap",
  "detour",
  "standoff",
  "quiet",
] as const;
/** In priority order: when several fit a move, the first is its label. */
export type Label = (typeof LABELS)[number];

/**
 * engine-losing: a threat after which the engine gives the mover under 50%
 * (review 114 N1). The danger is real on the board, but the move is no
 * feat: a meme may show the defender's fear, never cheer the threat.
 */
export type Tag =
  | Label
  | "missed-wall"
  | "missed-punish"
  | "kept-gain"
  | "engine-losing"
  | "own-wall"
  | "dodge"
  | "race-save"
  | "huh"
  | "no-escape"
  | "strong-threat"
  | "weak-threat"
  | "left-in-reach";

/**
 * The threat split (2026-11-01; measured over 30 games the same day: 122
 * threats). On a threat, from facts.ts defence:
 * - strong-threat: only a full turn answers it (two-actions), or nothing
 *   does (no-answer). 22 of 122; the engine gives the threat's side 99% (median).
 * - weak-threat: the other side captures first (wins-first). 6 of 122; the
 *   engine gives the threat's side 1% (median). A cheer meme never goes here.
 * A threat that one action answers (a step or one wall, 94 of 122) has
 * neither tag.
 */

/**
 * huh (Director, 2026-11-01, C43, the confused-Travolta clip: "when the
 * opponent makes a move that doesn't make sense"): a move a viewer cannot
 * explain, with the better move there to see on the board.
 * - missed-capture: the mover's cat could reach the mouse this turn
 *   (walk 1 or 2) and the game goes on (qKtSFAbX plies 74-80).
 * - ignored-threat: a cat is within 2 of the mover's mouse both before and
 *   after, the mouse stays put, and the engine's best move steps the mouse
 *   out of reach (ZZi1Fjp_ ply 62). Needs the engine.
 * - mouse-into-reach: the mover's own mouse steps from out of the cat's
 *   reach into it (NxKhTj4H ply 21, C28: "a doomed run").
 * - walk-away (C90, Nil 2026-12-04 on 3itYGlon 34: "the blue cat started
 *   moving away from the red mouse for no reason. this is not
 *   acknowledged, hence confusing"): the mover's cat was WALK_AWAY_CHASE or
 *   fewer steps from the mouse, and its own step (read alone, afterSteps)
 *   makes that walk longer, while no cat is within THREAT_WALK of the
 *   mover's own mouse (nothing forces it). Always shown: the hunter leaves
 *   and its counter climbs. A missed capture at walk 1 stays missed-capture
 *   (that shown huh is the C83 end); at walk 2 the walk-away is what the
 *   board shows (3itYGlon 34).
 * - cat-on-own-mouse: the mover's cat and mouse end on one cell, and did not
 *   start on one (NxKhTj4H plies 3, 7, C28: "his cat stands on his
 *   mouse's square"). Not when the cat's step makes its own walk shorter:
 *   the cat only passes its mouse's cell on its way (qbh10ebA ply 21, a
 *   2 -> 18 wall; a first step where the setup puts the mouse on the cat's
 *   path, l2fZ3oxY ply 0; Director, 2026-11-05). The step is read alone,
 *   on the walls before the move, so a wall of the mover's in the same
 *   move does not make it a huh (2_S7mz__ ply 1, Cg6 6 -> 5 with >d6;
 *   Nil, 2026-11-13).
 * `walk` is the closest such walk (for mouse-into-reach, after the move).
 * Walls that change no counter are no huh (C45, X-TQBFZA ply 11: Nil "didn't
 * make sense"): the board shows nothing odd.
 * A forced move is no huh (Director, 2026-11-05): after the other side's
 * move before it, no reply kept the mover's animals out of reach (defence
 * "no-answer", a trap), so every move loses and none is odd (Kw8fr9S6 27).
 * `shown`: the board itself shows the odd thing (C47, 2026-11-01: "a cat
 * beside a mouse that it does not take"; a text that names it is not
 * enough): the walk is SHOWN_WALK (the two pawns on next-door cells with no
 * wall between), or the cat stands on its own mouse. A catch at walk 2
 * needs the viewer to know a cat moves 2 steps a turn (FTFHyntE ply 31):
 * not shown. gs-confused-travolta goes only on a shown huh.
 */
export interface Huh {
  kind:
    | "missed-capture"
    | "ignored-threat"
    | "mouse-into-reach"
    | "walk-away"
    | "cat-on-own-mouse";
  walk: number;
  shown: boolean;
}

/**
 * left-in-reach (cycle 19, 2026-12-26): a blunder or turn that leaves the
 * mover's own animal in the other side's reach (THREAT_WALK before and after
 * the move), although a turn could answer it (facts.ts defence). The board
 * shows this mistake, where "the wall it skipped" is not on the board.
 * Measured the same day on 902 stored games: 54 such moves, and the next move
 * was the capture in 49. In all 54 the engine's best move takes the animal
 * out of reach. Without the engine's drop the same board has 357 moves, and
 * most are a side at 10% or less that races on: no mistake, no tag.
 * Not covered: a Classic home within reach (defence knows only animals).
 */
export interface LeftInReach {
  hunter: HuntChange["hunter"];
  target: HuntChange["target"];
  before: number;
  after: number;
  /** What it took to answer: one step or wall, or a full turn. */
  answer: Extract<Defence, "one-action" | "two-actions">;
}

/** Pawns this close stand on next-door cells with no wall between. */
export const SHOWN_WALK = 1;

/**
 * A move that destroys the other side (C49, Nil 2026-11-01: "when you get
 * destroyed by a move"): its walls add DESTROY_WALK or more to one of the
 * other side's walks, or it closes a trap.
 */
export const DESTROY_WALK = 10;

/**
 * C90: a cat this close to the mouse that steps away is a walk-away huh.
 * Measured 2026-12-05 on 1,387 stored scans: at 4 it fires in 24 games and
 * on 0 of the 68 posted ones; at 6, 61 games.
 */
export const WALK_AWAY_CHASE = 4;
/** A drop in the mover's win chance this large is a blunder. */
export const BLUNDER_DROP = 0.2;
/**
 * The engine's noise: same-seed reruns moved a position by up to 0.07
 * (measured 2026-10-25), 0.035 in win chance, so a reply that gives back
 * less than this keeps a blunder's gain.
 */
export const KEEP_DROP = 0.05;
/** One side is clearly ahead at this win chance (a turn flips it). */
export const CLEAR_CHANCE = 0.65;
/** From this win chance on, the winner stays ahead to the end. */
export const SEALED_CHANCE = 0.9;
/**
 * The engine's seal is a trap-closes only when its move changes a walk by
 * this much or more: a plain cat step changes one by 2 at most. Under it the
 * board shows no trap (C56, BInRtf1_ ply 28, Nil 2026-11-05: "it's just a
 * little go around around a single wall", the walk 9 -> 11).
 */
export const SEAL_SHOWN_WALK = 3;
/** An escape ends at least this far from the cat. */
export const ESCAPE_WALK = 4;
/**
 * A box-in (Wall Game PM, 2026-10-29): the move's walls cut a mouse's room
 * (facts.ts MouseRoom) by this share or more...
 */
export const BOX_CUT = 0.4;
/** ...and to this many cells or fewer (8x8 has 64). */
export const BOX_ROOM = 25;

/** Plies, 0-based. */
interface LinkEnds {
  from: number;
  to: number;
}

export type Link =
  | (LinkEnds & {
      kind: "blunder-punish";
      /**
       * Nil, 2026-10-29, on VX-IPenv: "it doesn't get punished". The punish
       * changes a walk by COST_WALK or more, and the next move does not
       * bring that walk back within UNDO_WALK of its old value. False means
       * the board does not show the blunder's cost.
       */
      costShown: boolean;
    })
  | (LinkEnds & {
      kind: "threat-save" | "threat-escape" | "sealed-capture";
    });

/** A punish shows its cost when it changes a walk by this much... */
export const COST_WALK = 5;
/** ...and the next move leaves that walk more than this from where it was. */
export const UNDO_WALK = 2;

/** costShown of the punish at `ply` (see Link). */
const costShownAt = (plies: PlyFacts[], ply: number): boolean =>
  // hunts[i] is the same hunt on every ply: facts.ts lists them in
  // huntsFor order, which is fixed per variant.
  plies[ply].hunts.some((h, i) => {
    if (Math.abs(h.after - h.before) < COST_WALK) return false;
    const next = plies[ply + 1];
    if (!next) return true;
    return Math.abs(next.hunts[i].after - h.before) > UNDO_WALK;
  });

/** The hunt a move's story is about, as the renderer's explain event wants it. */
export interface Focus {
  hunter: Hunt["hunter"];
  target: Hunt["target"];
  /** The walls the move placed, standard notation. */
  walls: string[];
  /** The hunt's walk before and after the move (race-replay.ts huntWalks). */
  before: number;
  after: number;
}

/**
 * The race as the counters show it (Director, 2026-10-31, C36): each side's
 * shortest walk and the side to move. Null walks: a variant where a side
 * hunts nothing.
 */
export interface RaceState {
  walks: Record<PlayerId, number | null>;
  toMove: PlayerId;
}

export interface PlyLabel {
  ply: number;
  moveNumber: number;
  mover: PlayerId;
  label: Label;
  strength: number;
  /** Every label that fits, and the sub-kinds; includes `label`. */
  tags: Tag[];
  focus: Focus;
  race: { before: RaceState; after: RaceState };
  /**
   * The mover's race gain against a plain two-step move (raceGain): 0 for a
   * step, +2 for walls that add 4 to the other side's walk.
   */
  raceGain: number;
  /**
   * Who wins the walk-only race (raceWinner) after a plain two-step move
   * instead of this one, and after this move. A save by the race (C36) is a
   * move that turns the first into the mover's opponent and the second into
   * the mover.
   */
  raceWinner: { plainStep: PlayerId | null; played: PlayerId | null };
  /** With the own-wall tag: the wall between the cat and the mouse, and when its owner placed it. */
  ownWall?: { wall: string; ply: number };
  /** With the huh tag: why the move makes no sense. */
  huh?: Huh;
  /** With the left-in-reach tag: whose animal stays in whose reach. */
  left?: LeftInReach;
  /**
   * With the missed-punish tag: the board shows the gift (C45, C47:
   * gs-terio-ooh only when the viewer SEES it): before the move the mover's
   * cat stood SHOWN_WALK from an animal it could take. A gift only the
   * engine's strip shows (X-TQBFZA ply 13) is false.
   */
  missedPunishShown?: boolean;
  /** C49: walls that add DESTROY_WALK or more to the other side's walk, or a closed trap. */
  destroys: boolean;
}

/** The race before move `ply` (or after the last when ply = length). */
const raceAt = (plies: PlyFacts[], ply: number): RaceState => {
  const walkOf = (f: PlyFacts, p: PlayerId, when: "before" | "after") => {
    const ws = f.hunts.filter((h) => h.hunter.player === p).map((h) => h[when]);
    return ws.length === 0 ? null : Math.min(...ws);
  };
  if (ply < plies.length) {
    const f = plies[ply];
    return {
      walks: { 1: walkOf(f, 1, "before"), 2: walkOf(f, 2, "before") },
      toMove: f.mover,
    };
  }
  const f = plies[ply - 1];
  return {
    walks: { 1: walkOf(f, 1, "after"), 2: walkOf(f, 2, "after") },
    toMove: f.mover === 1 ? 2 : 1,
  };
};

/**
 * The race from P1's side in moves, not steps: a move takes up to two steps,
 * and the side to move goes first, so a tie belongs to it. A plain step keeps
 * this value; a wall that adds 4 to the other walk moves it by 2.
 */
const tempo = (r: RaceState): number | null => {
  const { 1: a, 2: b } = r.walks;
  if (a === null || b === null) return null;
  return b - a + (r.toMove === 1 ? 1 : -1);
};

/**
 * Who wins the race if both sides only walk from here, two steps a move: the
 * side to move needs ceil(walk / 2) moves and goes first. Null with no race.
 */
/** A cat walks up to 2 steps a move: the moves a walk takes (C17). */
export const movesToCatch = (walk: number): number => Math.ceil(walk / 2);

export const raceWinner = (r: RaceState): PlayerId | null => {
  const { 1: a, 2: b } = r.walks;
  if (a === null || b === null) return null;
  const need = { 1: movesToCatch(a), 2: movesToCatch(b) };
  const first = r.toMove;
  const second: PlayerId = first === 1 ? 2 : 1;
  return need[first] <= need[second] ? first : second;
};

/** The race after a plain two-step move by the side to move in `r`. */
const plainStep = (r: RaceState): RaceState => {
  const m = r.toMove;
  const w = r.walks[m];
  return {
    walks: { ...r.walks, [m]: w === null ? null : Math.max(0, w - 2) },
    toMove: m === 1 ? 2 : 1,
  };
};

/**
 * A save by the race needs the opponent's cat this close (three moves): far
 * from the end, a wall war flips the walk-only race every few moves and the
 * flip means nothing (G0Oa_TzU ply 3, 9L8BLuex ply 8).
 */
export const RACE_SAVE_WALK = 6;

/**
 * The engine's noise on a CHANGE across one move: each position can be off by
 * 0.035 in win chance (KEEP_DROP's measurement), so a difference by up to
 * twice that. A detour the engine moves by no more than this changed nothing
 * that the engine can tell (the opening wall wars of -11, -12, -14, -15).
 */
export const ENGINE_NOISE = 0.07;

/** A win-chance swing this large makes a move a moment (C36 B). */
export const MOMENT_CHANCE = 0.15;

/** The race in words, as the counters show it. */
export const raceWords = (
  r: RaceState,
  names: Record<PlayerId, string>,
): string => {
  const { 1: a, 2: b } = r.walks;
  if (a === null || b === null) return "no race";
  if (a === b) return `tied ${a}-${b}, ${names[r.toMove]} to move`;
  const lead: PlayerId = a < b ? 1 : 2;
  return `${names[lead]} leads by ${Math.abs(a - b)} (${a}-${b}, ${names[r.toMove]} to move)`;
};

/** Who leads on the counters (the lower walk); null for a tie or no race. */
const counterLeader = (r: RaceState): PlayerId | null => {
  const { 1: a, 2: b } = r.walks;
  if (a === null || b === null || a === b) return null;
  return a < b ? 1 : 2;
};

/**
 * The counters show the move (C36 D): it flips who leads, or turns a tie into
 * a lead for the mover. The image check counts this as seen.
 */
export const countersShow = (l: PlyLabel): boolean => {
  const was = counterLeader(l.race.before);
  const now = counterLeader(l.race.after);
  if (now === null) return false;
  return was === null ? now === l.mover : was !== now;
};

/** The wall that would stand between two adjacent cells, in notation. */
const wallBetween = (a: string, b: string): string => {
  const [fa, ra] = [a.charCodeAt(0), Number(a.slice(1))];
  const [fb, rb] = [b.charCodeAt(0), Number(b.slice(1))];
  if (ra === rb) return `>${String.fromCharCode(Math.min(fa, fb))}${ra}`;
  return `^${a[0]}${Math.min(ra, rb)}`;
};

const manhattan = (a: string, b: string) =>
  Math.abs(a.charCodeAt(0) - b.charCodeAt(0)) +
  Math.abs(Number(a.slice(1)) - Number(b.slice(1)));

/**
 * A move worth a row and a seen check: any label but quiet, or a quiet move
 * with a board beat a viewer sees (a dodge, a cat stopped by its own wall).
 */
export const isMoment = (l: Pick<PlyLabel, "label" | "tags">): boolean =>
  l.label !== "quiet" ||
  l.tags.includes("dodge") ||
  l.tags.includes("own-wall") ||
  l.tags.includes("huh");

/** A race gain this large makes a move a moment (C36 B). */
export const MOMENT_GAIN = 2;

/**
 * A race gain this large ends a chase on the board (shutsOut): two plain
 * two-step moves of the cat, so its next step back does not undo it. A
 * judgement on few boards (5 of these moves in 1,029 games), not a measured
 * rate.
 */
export const SHUT_OUT_GAIN = 4;

/**
 * A detour the engine cannot confirm (the Director, 2026-12-28, g0lamky7 ply
 * 26: 3 -> 9 steps, the last time that cat came near). A mover above
 * 1 - ENGINE_NOISE cannot gain more than the noise, so there the board
 * decides: the cat was near and the walls throw it far back, and the move
 * lost nothing the engine can tell. A gain of 2 there stays a wall-war move:
 * the cat walks half of it back at once.
 */
const shutsOut = (
  e: NonNullable<PlyFacts["engine"]>,
  walkBefore: number | null,
  gain: number,
) =>
  e.before >= 1 - ENGINE_NOISE &&
  e.delta >= -ENGINE_NOISE &&
  walkBefore !== null &&
  walkBefore <= RACE_SAVE_WALK &&
  gain >= SHUT_OUT_GAIN;

/**
 * A move whose label the board shows by itself (C46, C56): not quiet, and not
 * an engine-only blunder or turn unless it also threatens (the cat steps into
 * reach) or makes a shown huh. Measured 2026-11-13 against the vision check
 * of the 54 games labelled with it (day-1105c to day-1112): 446 of 459 such
 * moves were seen (97%), and they hold 446 of the 493 seen moves (90%).
 */
export const isBoardMoment = (
  l: Pick<PlyLabel, "label" | "tags" | "huh">,
): boolean =>
  !["quiet", "blunder", "turn"].includes(l.label) ||
  l.tags.includes("threat") ||
  l.huh?.shown === true;

/**
 * How the board moments spread over the game, for the pick (C46: 6 or more
 * moments; C56: the first one early, no long quiet stretch).
 */
export interface Pace {
  /** The plies of the board moments, in order. */
  moments: number[];
  /**
   * The longest run of plies with no board moment (from and to inclusive;
   * the opening counts), or null when every ply is a moment.
   */
  longestQuiet: { from: number; to: number } | null;
  /**
   * The board moments after which the walk-only race (raceWinner, the
   * counters) has a different winner than after the board moment before
   * it (C69, Nil 2026-11-15 on wYcrCoxU: one save, then a quick catch, is
   * "not interesting enough"). A moment with no race is skipped.
   */
  leadChanges: number[];
  /**
   * The move that adds the most steps to the other side's walk, as the
   * counter shows it (race walks), ties to the earlier, a capture
   * excluded; null when no move adds a step (C73, Nil 2026-11-18 on
   * qKeMIIRp: "The biggest emitional piont is when red distance goes from
   * 3 to 13", ply 12, not the +6 at 19).
   */
  biggestJump: {
    ply: number;
    mover: PlayerId;
    before: number;
    after: number;
  } | null;
}

export const paceOf = (
  plies: Pick<PlyLabel, "ply" | "mover" | "label" | "tags" | "huh" | "race">[],
): Pace => {
  let biggestJump: Pace["biggestJump"] = null;
  for (const l of plies) {
    if (l.label === "capture") continue;
    const other: PlayerId = l.mover === 1 ? 2 : 1;
    const before = l.race.before.walks[other];
    const after = l.race.after.walks[other];
    if (before === null || after === null || after <= before) continue;
    if (
      biggestJump === null ||
      after - before > biggestJump.after - biggestJump.before
    )
      biggestJump = { ply: l.ply, mover: l.mover, before, after };
  }
  const board = plies.filter(isBoardMoment);
  const moments = board.map((l) => l.ply);
  const leadChanges: number[] = [];
  let lead: PlayerId | null = null;
  for (const l of board) {
    const now = raceWinner(l.race.after);
    if (now === null) continue;
    if (lead !== null && now !== lead) leadChanges.push(l.ply);
    lead = now;
  }
  let longestQuiet: Pace["longestQuiet"] = null;
  let from = 0;
  for (const end of [...moments, plies.length]) {
    const to = end - 1;
    if (
      to >= from &&
      (longestQuiet === null || to - from > longestQuiet.to - longestQuiet.from)
    )
      longestQuiet = { from, to };
    from = end + 1;
  }
  return { moments, longestQuiet, leadChanges, biggestJump };
};

/** A missed win: the mover's engine chance before the move (C78). */
export const MISSED_WIN_BEFORE = 0.9;
/** ... and after the move it played. */
export const MISSED_WIN_AFTER = 0.5;
/**
 * The deep check confirms a missed win (the bar the Director and GSW agreed
 * on 2026-11-22 for the puzzle ending, C78): the deep chance before is
 * MISSED_WIN_BEFORE or more, after the played move DEEP_AFTER or less, and
 * the deep self-play wins in the mover's DEEP_WIN_TURNS (a win in the first
 * turn is no puzzle; a longer one is too far to see in a 3 s hold).
 */
export const DEEP_AFTER = 0.3;
export const DEEP_WIN_TURNS = { min: 2, max: 3 } as const;

/**
 * A move that threw a win away (C78, the puzzle ending): the mover had
 * MISSED_WIN_BEFORE or more on the engine before it and MISSED_WIN_AFTER or
 * less after it, and could not win in this turn (no own hunt within
 * CAPTURE_REACH: that is a missed capture, a one-turn win, no puzzle).
 */
export interface MissedWin {
  ply: number;
  moveNumber: number;
  mover: PlayerId;
  /** The mover's seat name. */
  seat: string;
  /** The engine's chance for the mover before and after the move. */
  before: number;
  after: number;
  played: string;
  /** The engine's best move in the position before; null if none. */
  best: string | null;
  /** The deep check (facts.deep) of this ply; null when it did not run. */
  deep: DeepCheck | null;
  /** The mover's turn in which the deep self-play wins; null if it does not. */
  winTurn: number | null;
  /** The deep check's verdict; null when it did not run. */
  confirmed: boolean | null;
}

/** The plies of the missed wins (MissedWin), from the engine and the board. */
export const missedWinPlies = (facts: GameFacts): number[] =>
  facts.plies
    .filter(
      (f) =>
        f.engine !== null &&
        f.engine.before >= MISSED_WIN_BEFORE &&
        f.engine.after <= MISSED_WIN_AFTER &&
        !f.hunts.some(
          (h) => h.hunter.player === f.mover && h.before <= CAPTURE_REACH,
        ),
    )
    .map((f) => f.ply);

const missedWinsOf = (facts: GameFacts): MissedWin[] => {
  const names = seatNames(facts);
  return missedWinPlies(facts).map((ply) => {
    const f = facts.plies[ply];
    const deep = facts.deep?.checks.find((c) => c.ply === ply) ?? null;
    // The self-play starts with the mover and is cut at its end, so a win
    // by the mover is its last move, in turn ceil(length / 2).
    const winTurn =
      deep && deep.selfPlayWinner === f.mover
        ? Math.ceil(deep.selfPlay.length / 2)
        : null;
    return {
      ply,
      moveNumber: f.moveNumber,
      mover: f.mover,
      seat: names[f.mover],
      before: f.engine!.before,
      after: f.engine!.after,
      played: f.notation,
      best: f.engine!.bestMove,
      deep,
      winTurn,
      confirmed:
        deep === null
          ? null
          : deep.before !== null &&
            deep.before >= MISSED_WIN_BEFORE &&
            deep.after !== null &&
            deep.after <= DEEP_AFTER &&
            winTurn !== null &&
            winTurn >= DEEP_WIN_TURNS.min &&
            winTurn <= DEEP_WIN_TURNS.max,
    };
  });
};

export interface GameLabels {
  plies: PlyLabel[];
  links: Link[];
  /**
   * The game's turning point in a newcomer's words (C36 F), from the engine
   * curve (or the counters with no engine). Plies, 0-based.
   */
  turningPoint: string;
  pace: Pace;
  /** The missed wins, in ply order (C78). */
  missedWins: MissedWin[];
}

const clamp01 = (x: number) =>
  Math.round(Math.max(0, Math.min(1, x)) * 100) / 100;

const own = (f: PlyFacts) => f.hunts.filter((h) => h.hunter.player === f.mover);
const theirs = (f: PlyFacts) =>
  f.hunts.filter((h) => h.hunter.player !== f.mover);
const rise = (h: HuntChange) => h.after - h.before;
const largest = (hunts: HuntChange[], by: (h: HuntChange) => number) =>
  hunts.reduce<HuntChange | null>(
    (best, h) => (best === null || by(h) > by(best) ? h : best),
    null,
  );
const best = (hunts: HuntChange[]) =>
  hunts.length === 0 ? null : Math.min(...hunts.map((h) => h.before));
const bestAfter = (hunts: HuntChange[]) =>
  hunts.length === 0 ? null : Math.min(...hunts.map((h) => h.after));
const focusOf = (f: PlyFacts, h: HuntChange): Focus => ({
  hunter: h.hunter,
  target: h.target,
  walls: f.walls,
  before: h.before,
  after: h.after,
});
export const isAnimal = (h: HuntChange) => h.target.type !== "home";
const adjacent = (a: string, b: string) => {
  const col = Math.abs(a.charCodeAt(0) - b.charCodeAt(0));
  const row = Math.abs(Number(a.slice(1)) - Number(b.slice(1)));
  return col + row === 1;
};

/** The huh of a move that does not end the game (see Huh), or null. */
const huhOf = (f: PlyFacts): Huh | null => {
  const closest = (hunts: HuntChange[]) =>
    Math.min(...hunts.map((h) => h.before));
  const reach = own(f).filter(
    (h) => isAnimal(h) && h.before > 0 && h.before <= THREAT_WALK,
  );
  const shownAt = (walk: number) => walk <= SHOWN_WALK;
  if (reach.length > 0 && shownAt(closest(reach)))
    return { kind: "missed-capture", walk: closest(reach), shown: true };
  const threatened = theirs(f).some(
    (h) => isAnimal(h) && h.before <= THREAT_WALK,
  );
  const away = own(f).filter(
    (h) =>
      h.hunter.type === "cat" &&
      isAnimal(h) &&
      h.hunterFrom !== h.hunterTo &&
      h.before <= WALK_AWAY_CHASE &&
      h.afterSteps > h.before,
  );
  if (away.length > 0 && !threatened)
    return { kind: "walk-away", walk: closest(away), shown: true };
  if (reach.length > 0) {
    const walk = closest(reach);
    return { kind: "missed-capture", walk, shown: shownAt(walk) };
  }
  const e = f.engine;
  const ignored = f.hunts.filter(
    (h, i) =>
      h.hunter.player !== f.mover &&
      isAnimal(h) &&
      h.before <= THREAT_WALK &&
      h.after <= THREAT_WALK &&
      h.targetFrom === h.targetTo &&
      e?.bestWalks != null &&
      // bestWalks and hunts are both in huntsFor order (facts.ts).
      e.bestWalks[i] > THREAT_WALK &&
      e.bestSteps.some((s) => s.pawn === h.target.type),
  );
  if (ignored.length > 0)
    return {
      kind: "ignored-threat",
      walk: closest(ignored),
      shown: shownAt(closest(ignored)),
    };
  const into = theirs(f).filter(
    (h) =>
      isAnimal(h) &&
      h.targetFrom !== h.targetTo &&
      h.before > THREAT_WALK &&
      h.after <= THREAT_WALK,
  );
  if (into.length > 0) {
    const walk = Math.min(...into.map((h) => h.after));
    return { kind: "mouse-into-reach", walk, shown: shownAt(walk) };
  }
  // The mover's own cat (a hunter) and own mouse (a target) on one cell.
  const cat = own(f).find((h) => h.hunter.type === "cat");
  const mouse = theirs(f).find((h) => h.target.type === "mouse");
  if (
    cat &&
    mouse &&
    cat.hunterTo === mouse.targetTo &&
    cat.hunterFrom !== mouse.targetFrom &&
    cat.afterSteps >= cat.before
  )
    return { kind: "cat-on-own-mouse", walk: mouse.after, shown: true };
  return null;
};

/**
 * The animal of the mover that the move at `ply` leaves in reach (see
 * LeftInReach), the closest one; null when none is, or no turn could answer.
 * The caller checks that the move is a mistake.
 */
const leftInReachAt = (plies: PlyFacts[], ply: number): LeftInReach | null => {
  const answer = plies[ply - 1]?.defence;
  if (answer !== "one-action" && answer !== "two-actions") return null;
  const h = largest(
    theirs(plies[ply]).filter(
      (x) =>
        isAnimal(x) &&
        x.before <= THREAT_WALK &&
        x.after > 0 &&
        x.after <= THREAT_WALK,
    ),
    (x) => -x.after,
  );
  if (h === null) return null;
  const { hunter, target, before, after } = h;
  return { hunter, target, before, after, answer };
};

/** Each label that fits one ply on its own, with its strength and focus. */
interface Fit {
  label: Label;
  strength: number;
  hunt: HuntChange;
}

export const labelGame = (facts: GameFacts): GameLabels => {
  const { plies } = facts;
  const variant = facts.game.variant as Variant;
  const minJump = minJumpFor(variant);
  const fits: Fit[][] = plies.map(() => []);
  const tags: Tag[][] = plies.map(() => []);
  const links: Link[] = [];
  const fit = (ply: number, label: Label, strength: number, hunt: HuntChange) =>
    fits[ply].push({ label, strength: clamp01(strength), hunt });

  // A blunder needs the engine; a game-ending move is never one.
  const blunders = new Set(
    plies.flatMap((f) =>
      f.engine && !f.end && f.engine.delta <= -BLUNDER_DROP ? [f.ply] : [],
    ),
  );
  const threats = new Map<number, HuntChange>();
  const races = plies.map((_, k) => raceAt(plies, k));
  races.push(raceAt(plies, plies.length));
  /** The mover's tempo change across plies [from, to], 0 when there is no race. */
  const gainOver = (from: number, to: number, mover: PlayerId) => {
    const a = tempo(races[from]);
    const b = tempo(races[to + 1]);
    if (a === null || b === null) return 0;
    return (mover === 1 ? 1 : -1) * (b - a);
  };
  const gains = plies.map((f, k) => gainOver(k, k, f.mover));
  /**
   * A wall in a wall war (C36 B): the reply gives the gain back, or the move
   * only gives back the reply before it. Both leave the race within 2 over two
   * plies, so the move is no moment.
   */
  const answered = (ply: number) => {
    const m = plies[ply].mover;
    const back =
      ply + 1 < plies.length &&
      Math.abs(gainOver(ply, ply + 1, m)) < MOMENT_GAIN;
    const answers =
      ply > 0 &&
      gains[ply - 1] <= -MOMENT_GAIN &&
      Math.abs(gainOver(ply - 1, ply, m)) < MOMENT_GAIN;
    return back || answers;
  };
  const winners = plies.map((_, k) => ({
    plainStep: raceWinner(plainStep(races[k])),
    played: raceWinner(races[k + 1]),
  }));
  /** The move turns the walk-only race from the opponent's to the mover's. */
  const raceFlip = (k: number) => {
    const m = plies[k].mover;
    const w = winners[k];
    return w.plainStep !== null && w.plainStep !== m && w.played === m;
  };
  /** Who placed each wall, and when. */
  const wallOwner = new Map<string, { player: PlayerId; ply: number }>();
  const ownWalls = new Map<number, { wall: string; ply: number }>();
  const huhs = new Map<number, Huh>();
  const lefts = new Map<number, LeftInReach>();

  plies.forEach((f, ply) => {
    for (const w of f.walls) wallOwner.set(w, { player: f.mover, ply });
    if (f.hunts.length === 0) {
      throw new Error(
        `ply ${ply}: the variant ${variant} has no hunt, so no move has a focus`,
      );
    }
    const e = f.engine;
    const mine = own(f);
    const yours = theirs(f);
    const moved = largest(f.hunts, (h) => Math.abs(rise(h))) ?? f.hunts[0];

    // The end on the board.
    if (f.end) {
      // Whoever moved: a mouse can also step onto the cat (v-lQeZ8T's
      // last move, 2026-10-29), and that is the capture too.
      const caught =
        mine.find((h) => h.after === 0) ?? f.hunts.find((h) => h.after === 0);
      if (caught) {
        fit(ply, caught.target.type === "home" ? "home" : "capture", 1, caught);
      }
    }

    // The engine's verdict on the move.
    if (e && !f.end) {
      if (blunders.has(ply)) {
        // A turn hands the game over: the favored side flips, and the reply
        // keeps it (a reply that is a blunder too gives it back at once).
        const flips =
          e.before >= CLEAR_CHANCE &&
          e.after <= 1 - CLEAR_CHANCE &&
          !blunders.has(ply + 1);
        // The hunt the mover now loses on: the other side's closest cat.
        const danger =
          largest(yours, (h) => -h.after) ??
          largest(mine, (h) => rise(h)) ??
          moved;
        fit(ply, flips ? "turn" : "blunder", -e.delta / 0.5, danger);
        if (flips) tags[ply].push("blunder");
        const missed = e.bestWalls.filter((w) => !f.walls.includes(w));
        if (missed.length > 0) tags[ply].push("missed-wall");
        const left = leftInReachAt(plies, ply);
        if (left) {
          tags[ply].push("left-in-reach");
          lefts.set(ply, left);
        }
      }
      const prev = plies[ply - 1];
      if (prev && blunders.has(ply - 1) && prev.mover !== f.mover) {
        if (e.delta > -KEEP_DROP) {
          // A punish is a reply that keeps the gain AND that a viewer can
          // see (VR1, 2026-10-29: "both walks stay at 12" is no punish):
          // the other side's cat sent around a wall (minJump or more), or
          // the mover's own cat within reach. A reply that only keeps the
          // gain is tagged kept-gain and keeps its own label.
          const theirRise = largest(yours, rise);
          const reach = mine.find(
            (h) =>
              isAnimal(h) &&
              h.after > 0 &&
              h.after <= THREAT_WALK &&
              h.after < h.before,
          );
          // C36 C: a wall punish must show its cost on the board
          // (costShown); a punish of a blunder no viewer sees is no punish.
          const seen =
            (theirRise !== null &&
              rise(theirRise) >= minJump &&
              costShownAt(plies, ply)) ||
            reach !== undefined;
          if (seen) {
            const drop = prev.engine ? -prev.engine.delta : 0;
            fit(
              ply,
              "punish",
              drop / 0.5,
              theirRise !== null && rise(theirRise) >= minJump
                ? theirRise
                : reach!,
            );
            links.push({
              kind: "blunder-punish",
              from: ply - 1,
              to: ply,
              costShown: costShownAt(plies, ply),
            });
          } else {
            tags[ply].push("kept-gain");
          }
        } else if (blunders.has(ply)) {
          tags[ply].push("missed-punish");
        }
      }
    }

    // A threat: the mover's cat comes within reach, so the defender must
    // answer or lose. The board decides, not the engine (Director, 2026-10-31,
    // on ymU8fqsF ply 14): a cat 2 steps from the mouse is the danger a
    // viewer sees, even when the engine knows the defender has an answer.
    // The engine only sets the strength.
    for (const h of mine.filter(isAnimal)) {
      if (h.after === 0 || h.after > THREAT_WALK || h.before <= THREAT_WALK)
        continue;
      threats.set(ply, h);
      fit(ply, "threat", e ? Math.max(0.2, (e.after - 0.5) * 2) : 0.5, h);
      if (e && e.after < 0.5) tags[ply].push("engine-losing");
    }
    if (threats.has(ply)) {
      if (f.defence === "two-actions" || f.defence === "no-answer")
        tags[ply].push("strong-threat");
      if (f.defence === "wins-first") tags[ply].push("weak-threat");
    }

    // The defender's answer to the threat just before.
    const threat = threats.get(ply - 1);
    if (threat && !blunders.has(ply)) {
      const h = yours.find(
        (y) =>
          y.hunter.player === threat.hunter.player &&
          y.hunter.type === threat.hunter.type &&
          y.target.type === threat.target.type,
      );
      if (h && rise(h) >= RISE_WALK) {
        const ran = h.targetFrom !== h.targetTo;
        if (ran && h.before === 1 && h.after >= ESCAPE_WALK) {
          fit(ply, "escape", rise(h) / 8, h);
          links.push({ kind: "threat-escape", from: ply - 1, to: ply });
        } else {
          fit(ply, "save", rise(h) / 10, h);
          links.push({ kind: "threat-save", from: ply - 1, to: ply });
        }
      }
    } else if (!blunders.has(ply)) {
      // An escape with no engine threat before it: the mouse still ran.
      for (const h of yours.filter(isAnimal)) {
        if (h.before !== 1 || h.after < ESCAPE_WALK) continue;
        if (h.targetFrom === h.targetTo) continue;
        fit(ply, "escape", rise(h) / 8, h);
      }
    }

    // A mouse boxed in by the move's walls. Under a higher label (a
    // blunder, a save) it stays a tag, so the engine's verdict stays seen.
    if (f.walls.length > 0) {
      for (const room of f.rooms) {
        const cut = room.before === 0 ? 0 : 1 - room.after / room.before;
        if (cut < BOX_CUT || room.after > BOX_ROOM) continue;
        const h =
          mine.find(
            (x) =>
              x.target.player === room.target.player &&
              x.target.type === room.target.type,
          ) ?? moved;
        fit(ply, "box-in", cut / 0.8, h);
      }
    }

    // What the walls did, as a viewer sees it.
    if (f.walls.length > 0 && !blunders.has(ply)) {
      const theirBefore = best(yours);
      const theirAfter = bestAfter(yours);
      const ownBefore = best(mine);
      const ownAfter = bestAfter(mine);
      const theirRise =
        theirBefore === null || theirAfter === null
          ? 0
          : theirAfter - theirBefore;
      const ownRise =
        ownBefore === null || ownAfter === null ? 0 : ownAfter - ownBefore;
      if (theirRise >= minJump && theirRise >= ownRise) {
        // C36 B: a detour must move the race, not be a wall-war answer, and
        // move the engine by more than its noise (when there is an engine).
        const engineAgrees =
          !e || e.delta > ENGINE_NOISE || shutsOut(e, theirBefore, gains[ply]);
        if (gains[ply] >= MOMENT_GAIN && !answered(ply) && engineAgrees) {
          fit(ply, "detour", theirRise / 12, largest(yours, rise) ?? moved);
        } else tags[ply].push("detour");
      }
    }
    if (f.walls.length > 0) {
      const ownRise = largest(mine, rise);
      const theirRise = largest(yours, rise);
      if (
        ownRise &&
        rise(ownRise) >= RISE_WALK &&
        rise(ownRise) > (theirRise ? rise(theirRise) : 0)
      ) {
        if (blunders.has(ply)) tags[ply].push("self-trap");
        else fit(ply, "self-trap", rise(ownRise) / 12, ownRise);
      }
    }

    // Face to face with a wall between.
    for (const h of f.hunts.filter(isAnimal)) {
      if (h.after > 1 && adjacent(h.hunterTo, h.targetTo)) {
        const was = h.before > 1 && adjacent(h.hunterFrom, h.targetFrom);
        // A cat that steps to a new cell beside the mouse is a new near
        // miss, even when it was beside the mouse before (C36: 2Xnv0iiY 39).
        const fresh = !was || h.hunterFrom !== h.hunterTo;
        if (fresh) fit(ply, "standoff", 0.3, h);
        // C36 E: the wall that stops the cat is its own side's.
        const wall = wallBetween(h.hunterTo, h.targetTo);
        const owner = wallOwner.get(wall);
        if (fresh && owner?.player === h.hunter.player) {
          tags[ply].push("own-wall");
          ownWalls.set(ply, { wall, ply: owner.ply });
        }
      }
    }

    // C36 E: the mover's mouse steps away, or behind a wall.
    for (const h of yours.filter(isAnimal)) {
      if (h.targetFrom === h.targetTo || h.after === 0) continue;
      const behindWall =
        h.after - manhattan(h.hunterTo, h.targetTo) >
        h.before - manhattan(h.hunterFrom, h.targetFrom);
      if (rise(h) >= 2 || (rise(h) >= 1 && behindWall)) {
        if (!tags[ply].includes("dodge")) tags[ply].push("dodge");
      }
    }

    // C43: a move a viewer cannot explain. Not the end, and not a move
    // after a trap on the mover (every move loses).
    const forced = plies[ply - 1]?.defence === "no-answer";
    const huh = f.end || forced ? null : huhOf(f);
    if (huh) {
      tags[ply].push("huh");
      huhs.set(ply, huh);
    }

    // A save by the race (C36): without this move (a plain step instead)
    // the opponent wins the walk-only race; with it, the mover does. The cat
    // can be far: the walls or the mouse step decide who arrives first.
    const acts = f.walls.length > 0 || f.steps.some((s) => s.type !== "cat");
    const other: PlayerId = f.mover === 1 ? 2 : 1;
    const close = (races[ply].walks[other] ?? Infinity) <= RACE_SAVE_WALK;
    if (raceFlip(ply) && close && acts && !blunders.has(ply) && !f.end) {
      tags[ply].push("race-save");
      fit(ply, "save", 0.6, largest(yours, rise) ?? moved);
    }

    fit(ply, "quiet", 0, moved);
  });

  // A trap on the board (Director, 2026-11-01, DIRECTOR.md FORCED CAPTURE;
  // JbpdRM9D ply 20, RkLlIxBI ply 48): after the move the other side has no
  // reply that stops a capture next move (defence no-answer), and after the mover's
  // move before it, it had one. A cat step or walls; the tag no-escape tells
  // this rule from the engine's seal below, and a meme that needs "made by a
  // wall" reads the move's walls.
  plies.forEach((f, ply) => {
    const trapped = (k: number) => plies[k]?.defence === "no-answer";
    if (!trapped(ply) || trapped(ply - 2)) return;
    const h = largest(own(f).filter(isAnimal), (x) => -x.after) ?? f.hunts[0];
    fit(ply, "trap-closes", 0.8, h);
    tags[ply].push("no-escape");
  });

  // The winner's move that seals the game: from it on, the winner stays at
  // SEALED_CHANCE or more to the end.
  const winner = facts.winner;
  if (winner !== null && plies.every((f) => f.engine)) {
    const chance = (k: number) => {
      const f = plies[k];
      return f.mover === winner ? f.engine!.after : 1 - f.engine!.after;
    };
    let from = plies.length - 1;
    while (from > 0 && chance(from - 1) >= SEALED_CHANCE) from--;
    // `from` is the first ply after which the winner stays sealed.
    const f = plies[from];
    // C36 B: the move must swing the game (the win chance or the race);
    // crossing 90% by a few points seals nothing a viewer could see.
    const swings =
      f !== undefined && (f.engine!.delta >= MOMENT_CHANCE || raceFlip(from));
    // C56: and the board must show it.
    const shown = f?.hunts.some(
      (h) => isAnimal(h) && Math.abs(h.after - h.before) >= SEAL_SHOWN_WALK,
    );
    if (
      f?.mover === winner &&
      f.engine!.before < SEALED_CHANCE &&
      !f.end &&
      swings &&
      shown
    ) {
      const h = largest(own(f), (x) => -x.after) ?? f.hunts[0];
      fit(from, "trap-closes", 0.5 + (f.engine!.after - f.engine!.before), h);
      const last = plies.length - 1;
      if (plies[last].end) {
        links.push({ kind: "sealed-capture", from, to: last });
      }
    }
  }

  const labels = plies.map((f, ply): PlyLabel => {
    const order = (l: Label) => LABELS.indexOf(l);
    const sorted = [...fits[ply]].sort(
      (a, b) => order(a.label) - order(b.label),
    );
    const top = sorted[0];
    const all = new Set<Tag>([
      ...sorted
        .filter((x) => x.label !== "quiet" || sorted.length === 1)
        .map((x) => x.label),
      ...tags[ply],
    ]);
    const ownWall = ownWalls.get(ply);
    const huh = huhs.get(ply);
    const left = lefts.get(ply);
    const missed = all.has("missed-punish");
    const giftShown = own(f).some(
      (h) => isAnimal(h) && h.before > 0 && h.before <= SHOWN_WALK,
    );
    const theirRise = Math.max(0, ...theirs(f).map(rise));
    return {
      ply,
      moveNumber: f.moveNumber,
      mover: f.mover,
      label: top.label,
      strength: top.strength,
      tags: [...all],
      focus: focusOf(f, top.hunt),
      race: { before: races[ply], after: races[ply + 1] },
      raceWinner: winners[ply],
      raceGain: gains[ply],
      ...(ownWall ? { ownWall } : {}),
      ...(huh ? { huh } : {}),
      ...(left ? { left } : {}),
      ...(missed ? { missedPunishShown: giftShown } : {}),
      destroys:
        top.label === "trap-closes" ||
        (f.walls.length > 0 && theirRise >= DESTROY_WALK),
    };
  });
  return {
    plies: labels,
    links,
    turningPoint: turningPointOf(facts, labels, links),
    pace: paceOf(labels),
    missedWins: missedWinsOf(facts),
  };
};

/** The seat names, "P1"/"P2" when a seat is missing. */
const seatNames = (facts: GameFacts): Record<PlayerId, string> => ({
  1: facts.game.seats.find((s) => s.playerOrder === 1)?.name ?? "P1",
  2: facts.game.seats.find((s) => s.playerOrder === 2)?.name ?? "P2",
});

/**
 * The ply after which the winner stays ahead to the end: on the engine's
 * curve (50% or more) when every move is scored, else on the counters. Then
 * the sealing move and the end.
 */
const turningPointOf = (
  facts: GameFacts,
  labels: PlyLabel[],
  links: Link[],
): string => {
  const winner = facts.winner;
  const names = seatNames(facts);
  const n = facts.plies.length;
  if (winner === null || n === 0) return "No winner: the game is a draw.";
  const W = names[winner];
  const scored = facts.plies.every((f) => f.engine);
  const aheadAfter = (k: number): boolean => {
    if (scored) {
      const f = facts.plies[k];
      const c = f.mover === winner ? f.engine!.after : 1 - f.engine!.after;
      return c >= 0.5;
    }
    return counterLeader(labels[k].race.after) === winner;
  };
  let from = n - 1;
  while (from > 0 && aheadAfter(from - 1)) from--;
  const startAhead = scored
    ? (facts.plies[0].mover === winner
        ? facts.plies[0].engine!.before
        : 1 - facts.plies[0].engine!.before) >= 0.5
    : counterLeader(labels[0].race.before) === winner;
  const at = (k: number) => {
    const l = labels[k];
    const what = l.label === "quiet" ? "" : `, ${l.label}`;
    return `ply ${k} (move ${siteMove(k)}, ${names[l.mover]}${what})`;
  };
  const how = scored ? "on the engine's count" : "on the counters";
  const parts = [
    from === 0 && startAhead
      ? `${W} is ahead from the start ${how} and never falls behind`
      : `${W} is ahead ${how} from ${at(from)} to the end`,
  ];
  const sealed = links.find((k) => k.kind === "sealed-capture");
  if (sealed && sealed.from !== from) {
    parts.push(
      `${at(sealed.from)} seals it (the engine keeps ${W} at 90% or more)`,
    );
  }
  const last = labels[n - 1];
  parts.push(
    last.label === "capture" || last.label === "home"
      ? `${last.label === "home" ? "home" : "the capture"} at ply ${n - 1}`
      : `the game ends at ply ${n - 1} (${facts.game.result.reason})`,
  );
  return `${parts.join("; ")}.`;
};
