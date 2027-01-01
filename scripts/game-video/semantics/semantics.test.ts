import { describe, expect, test } from "bun:test";
import type { PlayerId } from "../../../shared/domain/game-types";
import type {
  Defence,
  EngineFacts,
  GameFacts,
  HuntChange,
  PlyFacts,
} from "./facts";
import { readFileSync } from "node:fs";
import { siteMove, siteMoveNumber } from "../site-move.mjs";
import {
  gameFacts,
  seatColorsOf,
  type DeepData,
  type EngineData,
  type SemanticGame,
} from "./facts";
import { deepCommand } from "./deep-check";
import { recentEndings, type StoredItem } from "./game-semantics";
import type { ForcedWin } from "./forced-win";
import type { SeatKind } from "../daily-candidates";
import type { ConfigFile } from "../../../official-custom-bot-client/src/config-schema";
import {
  countersShow,
  isBoardMoment,
  isMoment,
  labelGame,
  movesToCatch,
  paceOf,
  raceWords,
} from "./labels";
import {
  checkSentence,
  factsOf,
  forcedWinLine,
  missedWinLine,
  PUZZLE_RISK_AFTER,
  pickMarkLine,
  marksOut,
  endingWords,
  skeletonWords,
  storySkeleton,
  cornerEnding,
  sameEnding,
  type RecentEnding,
  pickMarks,
  puzzleGate,
  puzzlePlies,
  paceLine,
  playersLine,
  renderTable,
  writeSentences,
} from "./sentences";
import { checkSeen, claimOf, ENGINE_ONLY_REASON, engineOnly } from "./vision";

/*
 * Standard has two hunts: P1's cat to P2's mouse (walk1), P2's cat to P1's
 * mouse (walk2). A ply is written as the two walks before and after, the
 * mover's win chance before and after, and the walls.
 */
interface PlySpec {
  w1: [number, number];
  w2: [number, number];
  wc?: [number, number];
  walls?: string[];
  best?: string;
  bestWalls?: string[];
  bestSteps?: { pawn: "cat" | "mouse"; to: string }[];
  bestWalks?: [number, number];
  mouseRan?: boolean;
  /** The other side's mouse room before and after (default 40 -> 40). */
  room?: [number, number];
  end?: boolean;
  /** A move of walls only: no pawn step. */
  noStep?: boolean;
  /** How the other side can answer (default out-of-reach). */
  defence?: Defence;
}

const hunt = (
  hunter: PlayerId,
  [before, after]: [number, number],
  mouseRan = false,
): HuntChange => ({
  hunter: { player: hunter, type: "cat" },
  target: { player: hunter === 1 ? 2 : 1, type: "mouse" },
  before,
  after,
  afterSteps: after,
  hunterFrom: "a1",
  hunterTo: "a2",
  targetFrom: "h8",
  targetTo: mouseRan ? "h7" : "h8",
});

const gameOf = (
  specs: PlySpec[],
  winner: PlayerId | null = null,
): GameFacts => ({
  game: {
    gameId: "T",
    variant: "standard",
    boardWidth: 8,
    boardHeight: 8,
    initialState: {} as GameFacts["game"]["initialState"],
    moves: specs.map(() => "Ca2"),
    seats: [
      { playerOrder: 1, kind: "guest", name: "Guest Ferret" },
      { playerOrder: 2, kind: "official bot", name: "Normal Bot" },
    ],
    result: winner
      ? { winner, reason: "capture" }
      : { reason: "draw-agreement" },
  },
  winner,
  engineBotId: "dw-transformer",
  deep: null,
  forced: null,
  plies: specs.map((s, ply): PlyFacts => {
    const mover: PlayerId = ply % 2 === 0 ? 1 : 2;
    const engine: EngineFacts | null = s.wc
      ? {
          before: s.wc[0],
          after: s.wc[1],
          delta: s.wc[1] - s.wc[0],
          afterFromResult: false,
          bestMove: s.best ?? "Ca2",
          playedBest: !s.best,
          bestWalls: s.bestWalls ?? [],
          bestSteps: s.bestSteps ?? (s.best ? [] : [{ pawn: "cat", to: "a2" }]),
          bestWalks: s.bestWalks ?? null,
        }
      : null;
    return {
      ply,
      moveNumber: siteMoveNumber(ply),
      mover,
      notation: "Ca2",
      steps: s.noStep ? [] : [{ type: "cat", from: "a1", to: "a2" }],
      walls: s.walls ?? [],
      hunts: [
        hunt(1, s.w1, mover === 2 && s.mouseRan),
        hunt(2, s.w2, mover === 1 && s.mouseRan),
      ],
      rooms: [
        {
          target: { player: mover === 1 ? 2 : 1, type: "mouse" },
          hunters: [{ player: mover, type: "cat" }],
          before: (s.room ?? [40, 40])[0],
          after: (s.room ?? [40, 40])[1],
        },
      ],
      engine,
      end: s.end ? { winner: mover, reason: "capture" } : null,
      defence: s.end ? null : (s.defence ?? "out-of-reach"),
    };
  }),
});

const labels = (specs: PlySpec[], winner: PlayerId | null = null) =>
  labelGame(gameOf(specs, winner));

describe("labelGame", () => {
  test("a cat within 2 is a threat, whatever the engine says (ymU8fqsF ply 14)", () => {
    const losing = labels([{ w1: [4, 2], w2: [8, 8], wc: [0.4, 0.3] }]);
    expect(losing.plies[0].label).toBe("threat");
    expect(losing.plies[0].strength).toBe(0.2);
    expect(losing.plies[0].tags).toContain("engine-losing");
    const real = labels([{ w1: [4, 2], w2: [8, 8], wc: [0.5, 0.8] }]);
    expect(real.plies[0].label).toBe("threat");
    expect(real.plies[0].focus).toMatchObject({ before: 4, after: 2 });
    expect(real.plies[0].tags).not.toContain("engine-losing");
    const far = labels([{ w1: [5, 3], w2: [8, 8], wc: [0.5, 0.8] }]);
    expect(far.plies[0].label).toBe("quiet");
  });

  test("no engine: a threat from the board, no blunder", () => {
    const l = labels([{ w1: [4, 2], w2: [8, 8] }]);
    expect(l.plies[0].label).toBe("threat");
  });

  test("a save of a threat the engine calls losing is still a save", () => {
    const l = labels([
      { w1: [4, 2], w2: [8, 8], wc: [0.4, 0.3] },
      { w1: [2, 10], w2: [8, 8], wc: [0.7, 0.68], walls: ["^a1"] },
    ]);
    expect(l.plies[1].label).toBe("save");
    expect(l.links).toContainEqual({ kind: "threat-save", from: 0, to: 1 });
  });

  test("a save answers a threat, and is linked to it", () => {
    const l = labels([
      { w1: [4, 2], w2: [8, 8], wc: [0.5, 0.8] },
      { w1: [2, 9], w2: [8, 8], wc: [0.2, 0.25], walls: ["^a1"] },
    ]);
    expect(l.plies[1].label).toBe("save");
    expect(l.links).toContainEqual({ kind: "threat-save", from: 0, to: 1 });
  });

  test("the same wall with no threat before it is a detour", () => {
    const l = labels([
      { w1: [10, 8], w2: [8, 8], wc: [0.5, 0.5] },
      { w1: [8, 13], w2: [8, 8], wc: [0.5, 0.6], walls: ["^a1"] },
    ]);
    expect(l.plies[1].label).toBe("detour");
    // The same wall that the engine does not move beyond its noise: quiet.
    const flat = labels([
      { w1: [10, 8], w2: [8, 8], wc: [0.5, 0.5] },
      { w1: [8, 13], w2: [8, 8], wc: [0.5, 0.55], walls: ["^a1"] },
    ]);
    expect(flat.plies[1].label).toBe("quiet");
    expect(flat.plies[1].tags).toContain("detour");
  });

  test("an escape: the mouse runs from next to the cat to 4 or more", () => {
    const l = labels([
      { w1: [3, 1], w2: [8, 8], wc: [0.5, 0.5] },
      { w1: [1, 4], w2: [8, 8], wc: [0.5, 0.5], mouseRan: true },
    ]);
    expect(l.plies[1].label).toBe("escape");
  });

  test("a blunder and its punish are linked; the flip that holds is a turn", () => {
    const l = labels([
      {
        w1: [6, 6],
        w2: [6, 4],
        wc: [0.7, 0.2],
        best: ">c4.^c3",
        bestWalls: [">c4", "^c3"],
      },
      { w1: [6, 11], w2: [4, 4], wc: [0.8, 0.82], walls: ["^a3"] },
    ]);
    expect(l.plies[0].label).toBe("turn");
    expect(l.plies[0].tags).toContain("missed-wall");
    expect(l.plies[1].label).toBe("punish");
    expect(l.plies[1].strength).toBe(1);
    expect(l.links).toContainEqual({
      kind: "blunder-punish",
      from: 0,
      to: 1,
      costShown: true,
    });
  });

  test("a wall punish whose cost the board does not show is no punish (C36 C)", () => {
    const l = labels([
      {
        w1: [6, 6],
        w2: [6, 4],
        wc: [0.7, 0.2],
        best: ">c4.^c3",
        bestWalls: [">c4", "^c3"],
      },
      { w1: [6, 9], w2: [4, 4], wc: [0.8, 0.82], walls: ["^a3"] },
    ]);
    expect(l.plies[1].label).not.toBe("punish");
    expect(l.plies[1].tags).toContain("kept-gain");
    expect(l.links.filter((k) => k.kind === "blunder-punish")).toEqual([]);
  });

  test("a reply that keeps the gain but shows nothing is no punish (VR1 B1)", () => {
    const l = labels([
      { w1: [12, 12], w2: [12, 12], wc: [0.75, 0.28] },
      // Both walks stay at 12: the gain is kept, nothing is seen.
      { w1: [12, 12], w2: [12, 12], wc: [0.72, 0.76], walls: ["^a3", "^b3"] },
      { w1: [12, 12], w2: [12, 12], wc: [0.25, 0.25] },
    ]);
    expect(l.plies[1].label).toBe("quiet");
    expect(l.plies[1].tags).toContain("kept-gain");
    expect(l.links).toEqual([]);
    // The mover's own cat coming within reach is seen.
    const reach = labels([
      { w1: [6, 6], w2: [6, 6], wc: [0.75, 0.28] },
      { w1: [6, 6], w2: [4, 2], wc: [0.72, 0.76] },
    ]);
    expect(reach.plies[1].label).toBe("punish");
    expect(reach.plies[1].focus).toMatchObject({ before: 4, after: 2 });
  });

  test("a flip given back at once is a blunder, the reply a missed punish", () => {
    const l = labels([
      { w1: [6, 6], w2: [6, 6], wc: [0.9, 0.1] },
      { w1: [6, 6], w2: [6, 4], wc: [0.9, 0.1] },
      { w1: [6, 6], w2: [4, 12], wc: [0.9, 0.92], walls: [">b3"] },
    ]);
    expect(l.plies[0].label).toBe("blunder");
    expect(l.plies[1].label).toBe("turn");
    expect(l.plies[1].tags).toContain("missed-punish");
    expect(l.plies[2].label).toBe("punish");
  });

  test("own walls that lengthen the mover's own walk are a self-trap", () => {
    const l = labels([
      { w1: [4, 8], w2: [8, 9], wc: [0.5, 0.48], walls: ["^a1"] },
    ]);
    expect(l.plies[0].label).toBe("self-trap");
  });

  test("a mouse that steps onto the cat is the capture too", () => {
    // Ply 1 is P2's move: P1's cat walk (w1) to P2's mouse goes 2 -> 0.
    const game = gameOf([
      { w1: [3, 2], w2: [5, 5], wc: [0.9, 0.95] },
      { w1: [2, 0], w2: [5, 5], wc: [0.05, 0], end: true },
    ]);
    game.plies[1].end = { winner: 1, reason: "capture" };
    const l = labelGame(game);
    expect(l.plies[1].label).toBe("capture");
    expect(factsOf(game, l, 1).find((f) => f.id === "1.end")!.text).toBe(
      "Red's mouse steps onto Blue's cat (a capture): Blue wins.",
    );
  });

  test("the move that reaches the mouse is the capture", () => {
    const l = labels([{ w1: [2, 0], w2: [5, 5], wc: [1, 1], end: true }], 1);
    expect(l.plies[0].label).toBe("capture");
  });
});

describe("huh (C43)", () => {
  test("a cat 1 or 2 from the mouse that does not take it", () => {
    const l = labels([{ w1: [2, 1], w2: [8, 8], wc: [0.99, 0.99] }]);
    expect(l.plies[0].tags).toContain("huh");
    expect(l.plies[0].huh).toEqual({
      kind: "missed-capture",
      walk: 2,
      shown: false,
    });
    expect(isMoment(l.plies[0])).toBe(true);
    const took = labels([{ w1: [2, 0], w2: [8, 8], end: true }], 1);
    expect(took.plies[0].tags).not.toContain("huh");
  });

  test("a threatened mouse that stays when the best move steps it away", () => {
    const run = { pawn: "mouse" as const, to: "h7" };
    const l = labels([
      {
        w1: [8, 6],
        w2: [2, 2],
        wc: [0.1, 0.0],
        best: "Mh7",
        bestSteps: [run],
        bestWalks: [8, 4],
      },
    ]);
    expect(l.plies[0].huh).toEqual({
      kind: "ignored-threat",
      walk: 2,
      shown: false,
    });
    // bestWalks is in hunts order (VR1, review 133 N1): the step that saves
    // P1's mouse must raise hunts[1] (P2's cat), not hunts[0].
    const other = labels([
      {
        w1: [8, 6],
        w2: [2, 2],
        wc: [0.1, 0.0],
        best: "Mh7",
        bestSteps: [run],
        bestWalks: [8, 2],
      },
    ]);
    expect(other.plies[0].tags).not.toContain("huh");
    // The best move is a wall: no step a viewer sees.
    const wall = labels([
      {
        w1: [8, 6],
        w2: [2, 2],
        wc: [0.1, 0.0],
        best: ">g7",
        bestWalks: [8, 4],
      },
    ]);
    expect(wall.plies[0].tags).not.toContain("huh");
    // No engine: no way to know a step out of reach exists.
    expect(labels([{ w1: [8, 6], w2: [2, 2] }]).plies[0].tags).not.toContain(
      "huh",
    );
  });

  test("a cat step onto its own mouse is read alone, apart from the move's walls (2_S7mz__ ply 1)", () => {
    // P1's cat steps a1 -> b2, onto P1's mouse, with a wall of its own.
    const ontoMouse = (afterSteps: number) => {
      const facts = gameOf([{ w1: [6, 9], w2: [8, 8], walls: [">d6"] }]);
      const [cat, mouse] = facts.plies[0].hunts;
      Object.assign(cat, { hunterTo: "b2", afterSteps });
      Object.assign(mouse, { targetFrom: "b2", targetTo: "b2" });
      return labelGame(facts).plies[0].huh;
    };
    // The step alone makes the walk longer (6 -> 7): a real huh.
    expect(ontoMouse(7)).toEqual({
      kind: "cat-on-own-mouse",
      walk: 8,
      shown: true,
    });
    // The step alone makes it shorter (6 -> 5); only the wall makes it 9.
    expect(ontoMouse(5)).toBeUndefined();
  });

  test("walls that change no counter are no huh (C45, X-TQBFZA ply 11)", () => {
    const l = labels([
      { w1: [5, 5], w2: [3, 3], walls: ["^a1", "^b1"], noStep: true },
    ]);
    expect(l.plies[0].tags).not.toContain("huh");
    expect(fixtureLabels("X-TQBFZA").plies[11].tags).not.toContain("huh");
  });

  test("a forced move after a trap is no huh (Director, 2026-11-05)", () => {
    // P2 moves at ply 1; its mouse runs into the cat's reach (4 -> 1).
    const run = {
      w1: [4, 1] as [number, number],
      w2: [8, 8] as [number, number],
      mouseRan: true,
    };
    const free = labels([{ w1: [5, 4], w2: [8, 8] }, run]);
    expect(free.plies[1].huh?.kind).toBe("mouse-into-reach");
    const trapped = labels([
      { w1: [5, 4], w2: [8, 8], defence: "no-answer" },
      run,
    ]);
    expect(trapped.plies[1].tags).not.toContain("huh");
  });

  test("a mouse that steps into the cat's reach", () => {
    // P1 moves; hunt 2 is P2's cat on P1's mouse, which runs 4 -> 2.
    const l = labels([{ w1: [8, 8], w2: [4, 2], mouseRan: true }]);
    expect(l.plies[0].huh).toEqual({
      kind: "mouse-into-reach",
      walk: 2,
      shown: false,
    });
  });
});

describe("strong and weak threats (2026-11-01)", () => {
  test("z5S6UPIi 37: only a full turn answers Nil's threat: strong", () => {
    const l = fixtureLabels("z5S6UPIi");
    expect(l.plies[37].label).toBe("threat");
    expect(l.plies[37].tags).toContain("strong-threat");
  });

  test("FTFHyntE 32: the guest captures first: weak", () => {
    const l = fixtureLabels("FTFHyntE");
    expect(l.plies[32].tags).toContain("threat");
    expect(l.plies[32].tags).toContain("weak-threat");
    expect(l.plies[33].label).toBe("capture");
  });

  test("a threat one action answers has neither tag", () => {
    const l = labels([
      { w1: [4, 2], w2: [8, 8], wc: [0.5, 0.8], defence: "one-action" },
    ]);
    expect(l.plies[0].tags).not.toContain("strong-threat");
    expect(l.plies[0].tags).not.toContain("weak-threat");
  });
});

describe("trap-closes on the board (Director, 2026-11-01)", () => {
  test("the move after which the other side first has no safe reply", () => {
    const l = labels([
      { w1: [5, 3], w2: [8, 8] },
      { w1: [3, 3], w2: [8, 8] },
      { w1: [3, 1], w2: [8, 8], defence: "no-answer" },
      { w1: [1, 1], w2: [8, 8] },
    ]);
    expect(l.plies[2].label).toBe("trap-closes");
    expect(l.plies[2].tags).toContain("no-escape");
    expect(l.plies[0].tags).not.toContain("no-escape");
  });

  test("a trap that was already closed is not closed again", () => {
    const l = labels([
      { w1: [3, 1], w2: [8, 8], defence: "no-answer" },
      { w1: [1, 1], w2: [8, 8] },
      { w1: [1, 1], w2: [8, 8], defence: "no-answer" },
    ]);
    expect(l.plies[0].label).toBe("trap-closes");
    expect(l.plies[2].tags).not.toContain("no-escape");
  });

  test("JbpdRM9D: the cat on f2, the only way out of g2, closes it (ply 20)", () => {
    const l = fixtureLabels("JbpdRM9D");
    const closed = l.plies.filter((p) => p.tags.includes("no-escape"));
    expect(closed.map((p) => p.ply)).toEqual([20]);
    expect(l.plies[20].label).toBe("trap-closes");
    // Ply 15: the cat 1 from the mouse, but the bot walls it off.
    expect(l.plies[15].tags).not.toContain("no-escape");
  });
});

describe("trap words", () => {
  test("a self-trap allows a trap of one's own cat, not of the other side", () => {
    const game = gameOf([
      { w1: [4, 8], w2: [8, 9], wc: [0.5, 0.48], walls: ["^a1"] },
    ]);
    const l = labelGame(game);
    const facts = factsOf(game, l, 0);
    const cite = ["0.play", "0.label", "0.walk2"];
    expect(
      checkSentence("Blue traps its own cat with ^a1.", cite, facts),
    ).toEqual([]);
    expect(checkSentence("Blue traps Red with ^a1.", cite, facts)).toEqual([
      '"traps" needs a cited fact that says trap-closes or seal or box in',
    ]);
    // "own" elsewhere in the sentence does not make the trap the mover's.
    expect(
      checkSentence(
        "Blue traps Red's mouse in its own corner with ^a1.",
        cite,
        facts,
      ),
    ).toEqual([
      '"traps" needs a cited fact that says trap-closes or seal or box in',
    ]);
  });
});

describe("label words", () => {
  test('the tag "missed-punish" does not let a sentence say "punishes"', () => {
    const game = gameOf([
      { w1: [6, 6], w2: [6, 6], wc: [0.9, 0.1] },
      { w1: [6, 6], w2: [6, 4], wc: [0.9, 0.1] },
      { w1: [6, 6], w2: [4, 12], wc: [0.9, 0.92], walls: [">b3"] },
    ]);
    const l = labelGame(game);
    expect(l.plies[1].tags).toContain("missed-punish");
    const facts = factsOf(game, l, 1);
    expect(
      checkSentence("Red punishes the blunder.", ["1.play", "1.label"], facts),
    ).toEqual(['"punishes" needs a cited fact that says punish']);
  });
});

describe("factsOf", () => {
  test("the best move's walk is told only where it is better for the mover", () => {
    const best = (bestWalks: [number, number]) => {
      const game = gameOf([
        {
          w1: [6, 6],
          w2: [6, 4],
          wc: [0.7, 0.2],
          best: ">c4",
          bestWalls: [">c4"],
          bestWalks,
        },
      ]);
      return factsOf(game, labelGame(game), 0).find((f) => f.id === "0.best")!
        .text;
    };
    // The other side's cat 4 -> 9 with the best move: that is why it is best.
    expect(best([6, 9])).toContain("Red's cat would need 9 steps");
    // The mover's own cat longer (a wall that guards its mouse): not told.
    expect(best([8, 4])).not.toContain("would need");
  });
});

describe("box-in", () => {
  test("walls that cut a mouse's room by 40% and to 25 or fewer box it in", () => {
    const l = labels([
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.5, 0.5],
        walls: [">f4", "^g3"],
        room: [42, 20],
      },
    ]);
    expect(l.plies[0].label).toBe("box-in");
    // Not enough of a cut, or still too much room: no box-in.
    const small = labels([
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.5, 0.5],
        walls: [">f4"],
        room: [30, 20],
      },
    ]);
    expect(small.plies[0].tags).not.toContain("box-in");
    const roomy = labels([
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.5, 0.5],
        walls: [">f4"],
        room: [60, 30],
      },
    ]);
    expect(roomy.plies[0].tags).not.toContain("box-in");
  });

  test("under a blunder it is a tag, and the sentence may say boxes in", () => {
    const game = gameOf([
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.77, 0.36],
        walls: [">f4", "^g3"],
        room: [42, 20],
      },
    ]);
    const l = labelGame(game);
    expect(l.plies[0].label).toBe("blunder");
    expect(l.plies[0].tags).toContain("box-in");
    const facts = factsOf(game, l, 0);
    expect(facts.find((f) => f.id === "0.box")!.text).toBe(
      "The walls >f4 and ^g3 box in Red's mouse: the cells it reaches before Blue's cat fall from 42 to 20.",
    );
    expect(
      checkSentence(
        "Blue's walls >f4 and ^g3 box in Red's mouse, from 42 to 20 cells.",
        ["0.box", "0.play"],
        facts,
      ),
    ).toEqual([]);
    expect(
      checkSentence("Blue boxes in the board.", ["0.play"], facts),
    ).toEqual(['"boxes in" needs a cited fact that says box in']);
  });
});

describe("writeSentences and box-in", () => {
  test("a sentence on a box-in move that does not cite the box is retried", () => {
    const game = gameOf([
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.77, 0.36],
        walls: [">f4", "^g3"],
        room: [42, 20],
      },
    ]);
    const l = labelGame(game);
    const asked: string[] = [];
    const out = writeSentences(game, l, (input) => {
      asked.push(input);
      return asked.length === 1
        ? [
            {
              ply: 0,
              sentence: "Blue places >f4 and ^g3.",
              factIds: ["0.play"],
            },
          ]
        : [
            {
              ply: 0,
              sentence: "Blue's walls >f4 and ^g3 box in Red's mouse.",
              factIds: ["0.box", "0.play"],
            },
          ];
    });
    expect(asked[1]).toContain("does not tell the box-in (cite 0.box)");
    // A wall alone does not say it (VR1, 2026-10-30)...
    expect(asked[1]).toContain("does not say the box-in");
    expect(out.sentences![0]).toMatchObject({
      fallback: false,
      factIds: ["0.box", "0.play"],
    });
  });
});

describe("a box-in sentence says the box", () => {
  test("citing the box fact is not enough: the words must say it", () => {
    const game = gameOf([
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.5, 0.5],
        walls: [">f4", "^g3"],
        room: [42, 20],
      },
    ]);
    const l = labelGame(game);
    const asked: string[] = [];
    const out = writeSentences(game, l, (input) => {
      asked.push(input);
      return [
        {
          ply: 0,
          sentence:
            asked.length === 1
              ? "Blue plays a wall move."
              : "Blue's walls box in Red's mouse.",
          factIds: ["0.box", "0.play"],
        },
      ];
    });
    expect(asked[1]).toContain(
      'does not say the box-in (\\"box in\\" or its walls >f4, ^g3)',
    );
    expect(out.sentences![0].fallback).toBe(false);
  });
});

/** A stored game with its engine's scores (the date is in its note). */
const loadFixture = (gameId: string) =>
  JSON.parse(
    readFileSync(new URL(`fixtures/${gameId}.json`, import.meta.url), "utf8"),
  ) as {
    game: SemanticGame;
    engine: EngineData;
    deep?: DeepData;
    forced?: ForcedWin[];
  };

/** A stored game, labelled, with its stored deep checks if it has any. */
const fixtureLabels = (gameId: string) => {
  const { game, engine, deep } = loadFixture(gameId);
  return labelGame(gameFacts(game, engine, deep ?? null, null));
};

describe("the stored result over the replay's", () => {
  // A capture by P1 that the one-move rule (before 2026-09-01) made a draw:
  // the replay under today's rules calls it a win.
  const fixture = JSON.parse(
    readFileSync(new URL("fixtures/VX-IPenv.json", import.meta.url), "utf8"),
  ) as { game: SemanticGame; engine: EngineData };
  const draw = gameFacts(
    { ...fixture.game, result: { reason: "one-move-rule" } },
    fixture.engine,
    null,
    null,
  );

  test("a stored draw has no winner, and its last move says the rule", () => {
    // The same moves stored as a capture win: the replay is not asked.
    expect(fixture.game.result).toEqual({ winner: 1, reason: "capture" });
    expect(gameFacts(fixture.game, fixture.engine, null, null).winner).toBe(1);
    expect(draw.winner).toBeNull();
    const last = draw.plies.at(-1)!;
    expect(last.end).toEqual({ winner: null, reason: "one-move-rule" });
    const labels = labelGame(draw);
    expect(labels.plies.at(-1)!.label).toBe("capture");
    const end = factsOf(draw, labels, last.ply).find((f) =>
      f.id.endsWith(".end"),
    )!.text;
    expect(end).toContain("(a capture), but the other cat could catch");
    expect(end).not.toContain("wins");
  });

  test("the table's title says the draw", () => {
    const title = renderTable({
      facts: draw,
      labels: labelGame(draw),
      sentences: null,
      seen: null,
    }).split("\n")[0];
    expect(title).toEndWith(
      "27 plies (the site's move list ends at 14.), a draw (one-move-rule)",
    );
  });
});

/*
 * Regression fixtures: what a move of a real game means, by game id and ply
 * (0-based) only. Each one was a review finding on a daily video.
 */
describe("fixtures: what a move means", () => {
  test("v-lQeZ8T: the walls of ply 4 box in the mouse (a tag under the blunder)", () => {
    const l = fixtureLabels("v-lQeZ8T");
    expect(l.plies[4].label).toBe("blunder");
    expect(l.plies[4].tags).toContain("box-in");
  });

  test("v-lQeZ8T: the mouse's step at ply 25 (cat 1 -> 3) is no escape", () => {
    const l = fixtureLabels("v-lQeZ8T");
    expect(l.plies[25].label).toBe("quiet");
    expect(l.plies[25].focus).toMatchObject({ before: 1, after: 3 });
  });

  test("v-lQeZ8T: ply 33, the mouse steps onto the cat, is the capture", () => {
    const l = fixtureLabels("v-lQeZ8T");
    expect(l.plies[33].label).toBe("capture");
    expect(l.plies[33].mover).toBe(2);
    expect(l.plies[33].focus.hunter).toEqual({ player: 1, type: "cat" });
  });

  test("VX-IPenv: the threat at ply 14 is on the guest's mouse", () => {
    const l = fixtureLabels("VX-IPenv");
    expect(l.plies[14].label).toBe("threat");
    expect(l.plies[14].focus.target).toEqual({ player: 2, type: "mouse" });
  });

  test("8FroT1GU: the capture at ply 44, no turn after ply 7, no trap-closes (C36)", () => {
    const l = fixtureLabels("8FroT1GU");
    expect(l.plies[44].label).toBe("capture");
    // The engine crosses 90% on a move that swings it by under 15 points:
    // nothing a viewer sees, so no seal and no sealed-capture link. The trap
    // on the board closes at ply 42 (the cat's Cf2), two plies before.
    expect(
      l.plies.filter((p) => p.label === "trap-closes").map((p) => p.ply),
    ).toEqual([42]);
    expect(l.plies[42].tags).toContain("no-escape");
    expect(l.links.filter((k) => k.kind === "sealed-capture")).toEqual([]);
    expect(l.plies.filter((p) => p.ply > 7 && p.tags.includes("turn"))).toEqual(
      [],
    );
    expect(l.links.filter((k) => k.kind === "blunder-punish")).toEqual([]);
  });
});

describe("a box-in told by its walls", () => {
  test("a wall with the boxed mouse's owner says it; the own-walk form passes", () => {
    const game = gameOf([
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.5, 0.5],
        walls: [">f4", "^g3"],
        room: [42, 20],
      },
    ]);
    const l = labelGame(game);
    const out = writeSentences(game, l, () => [
      {
        ply: 0,
        sentence: "Blue's walls >f4 and ^g3 close Red's mouse in a corner.",
        factIds: ["0.box", "0.play"],
      },
    ]);
    expect(out.sentences![0].fallback).toBe(false);
    const facts = factsOf(game, l, 0);
    expect(
      checkSentence(
        "Blue's own cat walk stays at 9 steps.",
        ["0.walk1"],
        facts,
      ),
    ).toEqual([]);
  });
});

describe("the race and its moments (2Xnv0iiY, engine of 2026-10-31; C36)", () => {
  const l = fixtureLabels("2Xnv0iiY");
  // P1 is the human.
  const names = { 1: "Blue", 2: "Red" } as const;

  test("every ply carries the race before and after it, in words", () => {
    expect(l.plies[26].race.before).toEqual({
      walks: { 1: 9, 2: 9 },
      toMove: 1,
    });
    expect(raceWords(l.plies[26].race.before, names)).toBe(
      "tied 9-9, Blue to move",
    );
    expect(raceWords(l.plies[26].race.after, names)).toBe(
      "Blue leads by 2 (9-11, Red to move)",
    );
    // A plain cat step keeps the race; walls that add 4 gain 2.
    expect(l.plies[28].raceGain).toBe(0);
    expect(l.plies[10].raceGain).toBe(2);
  });

  test("the counters show a tie turned into the mover's lead", () => {
    expect(countersShow(l.plies[26])).toBe(true);
    // A cat step from a lead to a bigger lead flips nothing.
    expect(countersShow(l.plies[38])).toBe(false);
  });

  test("a wall-war answer is quiet with a detour tag", () => {
    // Ply 9: the bot's +4 on P1's cat, given back by P1's +4 at once.
    expect(l.plies[9].label).toBe("quiet");
    expect(l.plies[9].tags).toContain("detour");
  });

  test("own-wall: the bot's cat stops at its own wall >b2 of ply 7", () => {
    expect(l.plies[37].tags).toContain("own-wall");
    expect(l.plies[37].ownWall).toEqual({ wall: ">b2", ply: 7 });
    expect(isMoment(l.plies[37])).toBe(true);
  });

  test("dodge: P1's mouse steps behind a wall (b3 -> b2)", () => {
    expect(l.plies[34].tags).toContain("dodge");
    expect(isMoment(l.plies[34])).toBe(true);
    expect(l.plies[33].tags).not.toContain("dodge");
  });

  test("ply 26 is no trap-closes: it swings neither the race nor the engine", () => {
    // 9-9 with P1 to move, then 9-11 with P2 to move: the same race as a
    // plain step (7-9); the engine 89% -> 90%.
    expect(l.plies[26].raceGain).toBe(0);
    expect(l.plies[26].label).toBe("quiet");
    expect(l.turningPoint).toContain("from ply 9 (move 5..., Red)");
    expect(l.turningPoint).toContain("the capture at ply 40");
  });

  test("a near miss: the cat steps to a new cell beside the mouse (ply 39)", () => {
    expect(l.plies[39].label).toBe("standoff");
  });

  test("a save by the race: the bot's ^g1 at G0Oa_TzU ply 31", () => {
    const g = fixtureLabels("G0Oa_TzU");
    // It also leaves the guest no reply that stops the capture: the trap
    // label outranks the save, which stays a tag.
    expect(g.plies[31].label).toBe("trap-closes");
    expect(g.plies[31].tags).toContain("save");
    expect(g.plies[31].tags).toContain("race-save");
    expect(g.plies[31].raceWinner).toEqual({ plainStep: 1, played: 2 });
    // The opening wall war flips the walk-only race too, far from the end.
    expect(g.plies[3].tags).not.toContain("race-save");
  });
});

describe("costShown (VX-IPenv, engine of 2026-10-29)", () => {
  test("a punish that a wall undoes next move shows no cost; 2 -> 16 does", () => {
    const fixture = JSON.parse(
      readFileSync(new URL("fixtures/VX-IPenv.json", import.meta.url), "utf8"),
    ) as { game: SemanticGame; engine: EngineData };
    const l = labelGame(gameFacts(fixture.game, fixture.engine, null, null));
    const link = (from: number) =>
      l.links.find((k) => k.kind === "blunder-punish" && k.from === from);
    // Ply 9: Red's cat 2 -> 4, Blue's 3 -> 2; walled back at once.
    expect(link(8)).toMatchObject({ to: 9, costShown: false });
    // Ply 12: ^a1 ^b1, Blue's cat 2 -> 16.
    expect(link(11)).toMatchObject({ to: 12, costShown: true });
  });
});

describe("checkSentence", () => {
  const game = gameOf([
    {
      w1: [6, 6],
      w2: [6, 4],
      wc: [0.7, 0.2],
      best: ">c4.^c3",
      bestWalls: [">c4", "^c3"],
    },
    { w1: [6, 11], w2: [4, 4], wc: [0.8, 0.82], walls: ["^a3"] },
  ]);
  const l = labelGame(game);
  const facts = [...factsOf(game, l, 0), ...factsOf(game, l, 1)];
  const ids = (...names: string[]) => names.map((n) => `0.${n}`);

  test("a sentence made of cited facts passes", () => {
    expect(
      checkSentence(
        "Blue misses the walls >c4 and ^c3, and the win chance falls from 70% to 20%: a blunder.",
        ids("best", "engine", "label", "play"),
        facts,
      ),
    ).toEqual([]);
  });

  test("a number, a cell or a name the facts do not hold fails", () => {
    const reasons = checkSentence(
      "Guest Raven's cat needs 9 steps from e5.",
      ids("play", "walk1"),
      facts,
    );
    expect(reasons.join("; ")).toContain("number 9");
    expect(reasons.join("; ")).toContain("e5");
    expect(reasons.join("; ")).toContain("Guest Raven");
  });

  test("a judgment word needs a cited fact that says it", () => {
    expect(checkSentence("Blue punishes the bot.", ids("play"), facts)).toEqual(
      ['"punishes" needs a cited fact that says punish'],
    );
    expect(
      checkSentence("Red punishes the blunder.", ["1.play", "1.link1"], facts),
    ).toEqual([]);
  });

  test('"best" needs the top-choice fact, "misses" the preferred fact (VR1 B2)', () => {
    // Move 1 is the engine's top choice; move 0 is not (see the game above).
    const top = ["1.best", "1.play"];
    const notTop = ["0.best", "0.play"];
    expect(checkSentence("Red plays the best move.", top, facts)).toEqual([]);
    expect(checkSentence("Blue plays the best move.", notTop, facts)).toEqual([
      '"best" needs a cited fact that says top choice',
    ]);
    expect(checkSentence("Blue misses >c4.", notTop, facts)).toEqual([]);
    expect(checkSentence("Red skips a wall.", top, facts)).toEqual([
      '"skips" needs a cited fact that says preferred',
    ]);
  });

  test("engine notation is refused; the preferred move is told in words", () => {
    expect(
      checkSentence("Blue misses Cg5 with >c4.", ["0.best", "0.play"], facts),
    ).toContain("uses engine notation Cg5; say the pawn step in words");
    const game = gameOf([
      {
        w1: [6, 6],
        w2: [6, 6],
        wc: [0.7, 0.2],
        best: "Cg5.Mh4.>e7",
        bestWalls: [">e7"],
        bestSteps: [
          { pawn: "cat", to: "g5" },
          { pawn: "mouse", to: "h4" },
        ],
      },
    ]);
    const best = factsOf(game, labelGame(game), 0).find(
      (f) => f.id === "0.best",
    )!.text;
    expect(best).toBe(
      "Instead of this move, the engine preferred a cat step to g5 and a mouse step to h4 and the wall >e7.",
    );
  });

  test('number words are checked, "one" before a unit too (VR1 B3)', () => {
    const check = (sentence: string) =>
      checkSentence(sentence, ids("walk2"), facts);
    expect(check("Red's cat is one step from the mouse.")).toEqual([
      '"one step" (1) is not in the cited facts',
    ]);
    expect(check("Red's cat needs seventeen steps.")).toEqual([
      '"seventeen" (17) is not in the cited facts',
    ]);
    expect(check("Red's cat needs thirty steps.")).toHaveLength(1);
    expect(check("Red's cat needs four steps.")).toEqual([]);
    expect(check("One of the walls is >c4.")).toHaveLength(1); // >c4 uncited
  });

  test('"from N to M" must be a cited before/after pair, in order', () => {
    const check = (sentence: string) =>
      checkSentence(sentence, ids("walk2", "engine"), facts);
    expect(check("Red's walk falls from 6 to 4.")).toEqual([]);
    expect(check("Red's walk grows from 4 to 6.")).toEqual([
      '"from 4 to 6" is not a before/after pair of the cited facts',
    ]);
    expect(check("Blue's chance falls from 70% to 20%.")).toEqual([]);
    // Red's numbers under Blue's name (VR1: owner swaps).
    expect(
      checkSentence(
        "Blue's walk falls from 6 to 4.",
        ids("walk1", "walk2"),
        facts,
      ),
    ).toEqual([`"from 6 to 4" is not Blue's walk in the cited facts`]);
  });

  test("a win chance stands under its own player (VR1, 2026-12-28)", () => {
    // The engine fact: Blue's 70% before the move and 20% after it.
    const check = (sentence: string) =>
      checkSentence(sentence, ids("walk2", "engine"), facts);
    for (const [say, percents] of [
      [(who) => `${who}'s win chance falls from 70% to 20%.`, [70, 20]],
      [(who) => `${who}'s chance falls to 20%.`, [20]],
      [(who) => `The move drops ${who} from 70% to 20%.`, [70, 20]],
      [(who) => `The engine gives ${who} only 20%.`, [20]],
    ] as [(who: string) => string, number[]][]) {
      expect(check(say("Blue"))).toEqual([]);
      expect(check(say("Red"))).toEqual(
        percents.map((n) => `${n}% is not Red's win chance in the cited facts`),
      );
    }
    // The other side in the same clause is not the chance's owner.
    for (const sentence of [
      "Against Red's cat Blue's win chance falls from 70% to 20%.",
      "Blue's win chance drops against Red from 70% to 20%.",
      "Blue's chance falls to Red at 20%.",
    ])
      expect(check(sentence)).toEqual([]);
    // But a chance with its own name is, also after "to".
    expect(check("The wall leads to Red's chance of 20%.")).toEqual([
      "20% is not Red's win chance in the cited facts",
    ]);
  });

  test("colour words and uppercase cells are checked", () => {
    const check = (sentence: string) =>
      checkSentence(sentence, ids("play"), facts);
    expect(check("Red's cat moves.")).toEqual([
      '"Red" is not in the cited facts',
    ]);
    expect(check("Blue goes to C5.")).toEqual(["C5 is not in the cited facts"]);
  });

  test("a walk names its owner", () => {
    const check = (sentence: string) =>
      checkSentence(sentence, ids("walk2", "play"), facts);
    expect(check("Red's walk falls from 6 to 4.")).toEqual([]);
    expect(check("Red's cat walk falls from 6 to 4.")).toEqual([]);
    expect(check("Blue leaves the walk at 4 steps.")).toEqual([
      '"walk" must follow its owner ("Red\'s walk" or "Blue\'s walk")',
    ]);
    expect(check("Red cuts its walk to 4.")).toHaveLength(1);
  });

  test("intent and feeling fail, and so does a fact of another move", () => {
    const reasons = checkSentence("Blue panics.", ["7.play"], facts);
    expect(reasons.join("; ")).toContain("7.play");
    expect(reasons.join("; ")).toContain("panics");
  });

  test("a sentence that fails twice is replaced by the play fact", () => {
    let calls = 0;
    const out = writeSentences(game, l, () => {
      calls++;
      return [
        {
          ply: 0,
          sentence: "Blue wants 99 walls.",
          factIds: ["0.play"],
        },
        {
          ply: 1,
          sentence: "Red punishes the blunder.",
          factIds: ["1.play", "1.link1"],
        },
      ];
    });
    expect(calls).toBe(2);
    expect(out.sentences![0].fallback).toBe(true);
    expect(out.sentences![0].sentence).toBe(factsOf(game, l, 0)[0].text);
    expect(out.sentences![1]).toMatchObject({
      fallback: false,
      sentence: "Red punishes the blunder.",
    });
  });
});

describe("the players are Red and Blue (cycle 20, 2026-12-28)", () => {
  /** Every text of a game that a model or the Director reads. */
  const textsOf = (gameId: string, edit = (g: SemanticGame) => g) => {
    const { game, engine, deep, forced } = loadFixture(gameId);
    const facts = gameFacts(edit(game), engine, deep ?? null, forced ?? null);
    const labels = labelGame(facts);
    const s = { facts, labels, sentences: null, seen: null };
    let request = "";
    writeSentences(facts, labels, (input) => {
      request += input;
      return [];
    });
    let vision = "";
    checkSeen(s, "/tmp/tiles", (input) => {
      vision += input;
      return { plies: [], costUsd: 0 };
    });
    return { facts, labels, request, vision, table: renderTable(s) };
  };
  /** Both seats an official bot of one name, as a Normal v Normal lab game. */
  const twins = (g: SemanticGame): SemanticGame => ({
    ...g,
    seats: g.seats.map((x) => ({
      ...x,
      kind: "official bot" as const,
      name: "Normal Bot",
    })),
  });

  test("g0lamky7: the human is P1 and Blue, the bot is P2 and Red, in every text", () => {
    const { facts, labels, table } = textsOf("g0lamky7");
    expect(seatColorsOf(facts.game)).toEqual({ 1: "Blue", 2: "Red" });
    const fact = (id: string) =>
      factsOf(facts, labels, Number(id.split(".")[0])).find((f) => f.id === id)!
        .text;
    expect(fact("0.play")).toStartWith("Move 1: Blue ");
    expect(fact("0.who")).toBe("Blue is a guest player.");
    expect(fact("1.play")).toStartWith("Move 1: Red ");
    expect(fact("1.who")).toBe("Red is a bot.");
    expect(table.split("\n")[0]).toContain(
      "Guest Osprey (Blue, P1) vs Normal Bot (Red, P2)",
    );
    expect(table).toContain("Players: Red is BOT on the board, Blue is BRO.");
  });

  test("a seat's own name is only in the table's first line", () => {
    for (const id of ["g0lamky7", "EDP5pYum", "3IDHT0zF", "_T3d_YPz"]) {
      const { facts, request, vision, table } = textsOf(id);
      const [head, ...rest] = table.split("\n");
      for (const { name } of facts.game.seats) {
        expect(head).toContain(name);
        for (const text of [request, vision, rest.join("\n")])
          expect(text).not.toContain(name);
      }
    }
  });

  test("two seats with one name: each side keeps its own walk", () => {
    const { facts, labels, table } = textsOf("EDP5pYum", twins);
    expect(table.split("\n")[0]).toContain(
      "Normal Bot (Red, P1) vs Normal Bot (Blue, P2)",
    );
    // A move that changes one side's walk: the other side's name is refused.
    const ply = facts.plies.findIndex(
      (f) => f.hunts[1].after - f.hunts[1].before >= 2,
    );
    const { before, after } = facts.plies[ply].hunts[1];
    const check = (who: string) =>
      checkSentence(
        `${who}'s walk grows from ${before} to ${after}.`,
        [`${ply}.walk1`, `${ply}.walk2`],
        factsOf(facts, labels, ply),
      );
    expect(check("Blue")).toEqual([]);
    expect(check("Red")).toEqual([
      `"from ${before} to ${after}" is not Red's walk in the cited facts`,
    ]);
  });

  test("the board's names: fixed for a bot and a human, else the list's bro decides", () => {
    const { game } = loadFixture("g0lamky7");
    const both = (kind: SeatKind) => ({
      ...game,
      seats: game.seats.map((x) => ({ ...x, kind })),
    });
    expect(playersLine(both("official bot"))).toBe(
      "Players: two bots, so the edit list's `bro` decides who is BRO on the board: bro 1 is Red, bro 2 is Blue.",
    );
    expect(playersLine(both("guest"))).toBe(
      "Players: two humans, so the edit list's `bro` decides who is BRO on the board: bro 1 is Red, bro 2 is Blue.",
    );
  });

  test('"red" inside a word is no player and no colour (VR1 H1)', () => {
    const facts = [
      { id: "0.best", text: "Instead of this move, the engine preferred >c4." },
      { id: "0.play", text: "Move 1: Blue places a wall >a1." },
      { id: "0.walk", text: "Red's cat (on a1) needs 4 steps." },
    ];
    // "preferred" holds "red", but names no Red.
    expect(
      checkSentence("Blue walls the red cat.", ["0.best", "0.play"], facts),
    ).toEqual([
      '"cat" is not in the cited facts',
      '"red" is not in the cited facts',
    ]);
    expect(checkSentence("Red misses >c4.", ["0.best"], facts)).toEqual([
      '"Red" is not in the cited facts',
    ]);
    // Every colour is read, not only the first.
    expect(checkSentence("Blue walls Red.", ["0.play"], facts)).toEqual([
      '"Red" is not in the cited facts',
    ]);
    expect(
      checkSentence("Blue reduces it with >a1.", ["0.play"], facts),
    ).toEqual([]);
    expect(
      checkSentence("Blue slows Red's cat.", ["0.play", "0.walk"], facts),
    ).toEqual([]);
  });

  test("a seat's own name, or a made-up bot, is refused", () => {
    const facts = [{ id: "0.play", text: "Move 1: Red places a wall >a1." }];
    for (const name of ["Normal Bot", "Guest Ferret", "Red Bot"])
      expect(checkSentence(`${name} places >a1.`, ["0.play"], facts)).toContain(
        `"${name}" is not a player: the players are Red and Blue`,
      );
  });

  test("the image check says how a tile shows this ply's walls (VR1 H2; storyboard.ts: the player's colour in a yellow outline)", () => {
    const { vision } = textsOf("g0lamky7");
    expect(vision).toContain(
      "the walls of that ply have a yellow outline around their player's colour",
    );
    expect(vision).toContain('reads "steps red N · blue M"');
  });
});

describe("checkSeen (the image check)", () => {
  test("asks about labelled plies only, with their two tiles; a missing answer is not seen", () => {
    const game = gameOf([
      { w1: [9, 9], w2: [9, 9], wc: [0.5, 0.5] },
      {
        w1: [9, 9],
        w2: [9, 9],
        wc: [0.5, 0.5],
        walls: [">f4", "^g3"],
        room: [42, 20],
      },
      { w1: [9, 7], w2: [9, 9], wc: [0.5, 0.5] },
    ]);
    const labels = labelGame(game);
    let asked = "";
    const seen = checkSeen(
      { facts: game, labels, sentences: null, seen: null },
      "/tmp/tiles",
      (input) => {
        asked = input;
        return { plies: [], costUsd: 0 };
      },
    );
    expect(labels.plies.map((p) => p.label)).toEqual([
      "quiet",
      "box-in",
      "quiet",
    ]);
    expect(seen).toEqual([
      { ply: 1, seen: false, reason: "the model gave no answer" },
    ]);
    expect(asked).toContain(
      "ply 1: tiles tile-ply-0.png (before) and tile-ply-1.png (after)",
    );
    expect(asked).toContain("fall from 42 to 20");
    expect(asked).toContain("The players are Red and Blue");
    expect(asked).not.toContain("ply 0:");
  });

  test("the counters make a gain seen, never a mistake (C36 D)", () => {
    // Ply 1: P2's walls turn the 8-8 tie into P2's lead (8 vs 12 for P1).
    const run = (wc: [number, number]) => {
      const game = gameOf([
        { w1: [10, 8], w2: [10, 8], wc: [0.5, 0.5] },
        { w1: [8, 12], w2: [8, 8], wc, walls: [">f4", "^g3"] },
      ]);
      const labels = labelGame(game);
      return {
        label: labels.plies[1].label,
        seen: checkSeen(
          { facts: game, labels, sentences: null, seen: null },
          "/tmp/tiles",
          () => ({
            plies: [{ ply: 1, seen: false, reason: "no" }],
            costUsd: 0,
          }),
        ).find((x) => x.ply === 1)?.seen,
      };
    };
    expect(run([0.5, 0.6])).toEqual({ label: "detour", seen: true });
    expect(run([0.7, 0.4])).toEqual({ label: "blunder", seen: false });
  });

  /** checkSeen with a model that says "seen" to every ply it is asked about. */
  const checked = (specs: PlySpec[]) => {
    const game = gameOf(specs);
    const labels = labelGame(game);
    const prompts: string[] = [];
    const seen = checkSeen(
      { facts: game, labels, sentences: null, seen: null },
      "/tmp/tiles",
      (input) => {
        prompts.push(input);
        return {
          plies: labels.plies.map((l) => ({
            ply: l.ply,
            seen: true,
            reason: "yes",
          })),
          costUsd: 0,
        };
      },
    );
    return { labels: labels.plies.map((l) => l.label), prompts, seen };
  };

  test("cycle 18: only engine-only blunders and turns: no model call, none seen (xp1Hodcy 2-5: cat steps, 'nothing on the board, as expected' came back seen)", () => {
    const r = checked([
      { w1: [9, 7], w2: [9, 9], wc: [0.6, 0.2] },
      { w1: [7, 7], w2: [9, 7], wc: [0.8, 0.3] },
    ]);
    expect(r.labels).toEqual(["blunder", "turn"]);
    expect(r.prompts).toEqual([]);
    expect(r.seen).toEqual([
      { ply: 0, seen: false, reason: ENGINE_ONLY_REASON },
      { ply: 1, seen: false, reason: ENGINE_ONLY_REASON },
    ]);
  });

  test("cycle 18: the other moments of the game are asked about, and the result stays in ply order", () => {
    const r = checked([
      { w1: [9, 7], w2: [9, 9], wc: [0.6, 0.3] },
      { w1: [7, 7], w2: [9, 7], wc: [0.7, 0.7] },
      {
        w1: [7, 7],
        w2: [7, 7],
        wc: [0.3, 0.3],
        walls: [">f4", "^g3"],
        room: [42, 20],
      },
    ]);
    expect(r.labels).toEqual(["blunder", "quiet", "box-in"]);
    expect(r.prompts).toHaveLength(1);
    expect(r.prompts[0]).toContain("ply 2: tiles");
    expect(r.prompts[0]).not.toContain("ply 0: tiles");
    expect(r.seen).toEqual([
      { ply: 0, seen: false, reason: ENGINE_ONLY_REASON },
      { ply: 2, seen: true, reason: "yes" },
    ]);
  });

  test("cycle 18: a blunder is asked about when the board shows something, with that text", () => {
    /** The one prompt about ply 0, which must be a blunder. */
    const asks = (spec: PlySpec) => {
      const r = checked([{ wc: [0.6, 0.2], ...spec }]);
      expect(r.labels).toEqual(["blunder"]);
      expect(r.prompts).toHaveLength(1);
      expect(r.seen).toEqual([{ ply: 0, seen: true, reason: "yes" }]);
      return r.prompts[0];
    };
    // The cat 2 from the mouse, and the move leaves it there
    // (lab-2026-12-14-18 ply 28: the next move is the capture).
    expect(asks({ w1: [6, 4], w2: [2, 2] })).toContain(
      "before the move (2) and still after it (2): the move does not stop it",
    );
    // The mover's own step makes its walk longer (lab-2026-12-18-25 ply 8).
    expect(asks({ w1: [6, 7], w2: [7, 7] })).toContain(
      "its own steps 6 to 7, the other side's 7 to 7",
    );
    // The mover's mouse goes nearer to the cat (rrphYcaQ ply 4).
    expect(asks({ w1: [8, 8], w2: [7, 5], mouseRan: true })).toContain(
      "its own steps 8 to 8, the other side's 7 to 5",
    );
    // Walls that destroy the other side (lab-2026-12-09-13 ply 15).
    expect(
      asks({ w1: [11, 11], w2: [5, 15], walls: [">f5", ">f3"] }),
    ).toContain(
      "the new walls in the other side's way, the counter jumping up",
    );
    // A box-in under the blunder keeps its own text.
    expect(
      asks({
        w1: [9, 9],
        w2: [9, 9],
        walls: [">f4", "^g3"],
        room: [42, 20],
      }),
    ).toContain("the new walls next to the mouse close off");
    // A dodge is a board beat with no text yet: still asked.
    expect(asks({ w1: [9, 7], w2: [7, 9], mouseRan: true })).toContain(
      "also dodge",
    );
  });

  test("cycle 18: a classic cat within reach of its home that does not go there is asked about (y-SIW5_a ply 18, VR1 B1)", () => {
    /** One classic blunder by P1: its cat's walk home, then P2's. */
    const claim = (w1: [number, number], w2: [number, number]) => {
      const game = gameOf([{ w1, w2, wc: [0.99, 0.4], walls: [">a5"] }]);
      game.game.variant = "classic";
      for (const h of game.plies[0].hunts)
        h.target = { player: h.hunter.player, type: "home" };
      const labels = labelGame(game);
      const [l] = labels.plies;
      expect(["blunder", "turn"]).toContain(l.label);
      expect(l.tags).not.toContain("huh");
      const s = { facts: game, labels, sentences: null, seen: null };
      return { skipped: engineOnly(l), text: claimOf(s, 0) };
    };
    const missed = claim([2, 1], [2, 4]);
    expect(missed.skipped).toBe(false);
    expect(missed.text).toContain(
      "a pawn of the mover close enough to arrive on this turn (2), and it does not go there",
    );
    // One step farther, nothing shows.
    expect(claim([3, 1], [5, 7]).skipped).toBe(true);
  });

  test("cycle 18: walls that lengthen both walks the same show no fault (lab-2026-12-12-10 ply 7: 8 -> 12 for both)", () => {
    const r = checked([
      { w1: [8, 12], w2: [8, 12], wc: [0.6, 0.3], walls: [">a4", "^f2"] },
    ]);
    expect(r.labels).toEqual(["blunder"]);
    expect(r.prompts).toEqual([]);
  });
});

describe("CASES from C16 on: what a move means (2026-11-01)", () => {
  test("C17 ZJPRJ_kq: 1 step at ply 37 is one move; 3 steps at the end are two", () => {
    const l = fixtureLabels("ZJPRJ_kq");
    expect(l.plies[37].label).toBe("threat");
    expect(l.plies[37].focus.after).toBe(1);
    expect(movesToCatch(l.plies[37].focus.after)).toBe(1);
    // The ending bar's board: the guest's cat 3 steps from the mouse.
    const end = l.plies[42];
    expect(end.label).toBe("capture");
    expect(end.race.before.walks[2]).toBe(3);
    expect(movesToCatch(3)).toBe(2);
  });

  test("C28 NxKhTj4H: the guest's cat on its own mouse, then a run into the cat", () => {
    const l = fixtureLabels("NxKhTj4H");
    const odd = l.plies.filter((p) => p.huh).map((p) => [p.ply, p.huh!.kind]);
    expect(odd).toEqual([
      [3, "cat-on-own-mouse"],
      [7, "cat-on-own-mouse"],
      [21, "mouse-into-reach"],
    ]);
  });

  test("C56 BInRtf1_: the engine's seal at ply 28 changes a walk by 2, so it is no trap-closes", () => {
    const l = fixtureLabels("BInRtf1_");
    expect(l.plies[28].label).not.toBe("trap-closes");
    expect(l.plies[28].destroys).toBe(false);
    expect(l.links.filter((k) => k.kind === "sealed-capture")).toEqual([]);
    // A seal whose wall changes a walk by 10 stays (PnGQWON1 ply 20).
    expect(fixtureLabels("PnGQWON1").plies[20].label).toBe("trap-closes");
  });

  test("C56 BInRtf1_: ply 28 is no moment, and the first board moment is ply 24", () => {
    const l = fixtureLabels("BInRtf1_");
    // (a) A +2 detour is no moment, whatever the engine says.
    expect(isMoment(l.plies[28])).toBe(false);
    expect(isBoardMoment(l.plies[28])).toBe(false);
    // (c) "the excessive 4x at the beginning": 24 plies show nothing.
    expect(l.pace.moments[0]).toBe(24);
    expect(l.pace.longestQuiet).toEqual({ from: 0, to: 23 });
    // A pick with an early start (v-2026-11-05-9): the first at ply 6.
    expect(fixtureLabels("l2fZ3oxY").pace.moments[0]).toBe(6);
  });

  test("paceLine: the words the Director reads, with and without a seen check", () => {
    // The daily look: the human P1 blue, the bot P2 red (qKeMIIRp's seats).
    const COLORS = { 1: "Blue", 2: "Red" } as const;
    const pace = {
      moments: [4, 9],
      longestQuiet: { from: 10, to: 30 },
      leadChanges: [9],
      biggestJump: { ply: 12, mover: 1 as PlayerId, before: 3, after: 13 },
    };
    expect(paceLine(pace, null, COLORS)).toBe(
      "Pace: 2 board moments; the first at 3. (ply 4); the race lead changes once (ply 9); biggest walk jump: Red 3 -> 13 at ply 12 (move 7., by Blue); the longest quiet run plies 10-30 (21 plies)",
    );
    const seen = [
      { ply: 4, seen: false, reason: "" },
      { ply: 9, seen: true, reason: "" },
    ];
    expect(paceLine(pace, seen, COLORS)).toBe(
      "Pace: 2 board moments; the first at 3. (ply 4); the race lead changes once (ply 9); biggest walk jump: Red 3 -> 13 at ply 12 (move 7., by Blue); the longest quiet run plies 10-30 (21 plies); seen 1 of 2 checked, the first seen at ply 9",
    );
    expect(
      paceLine(
        {
          moments: [],
          longestQuiet: { from: 0, to: 9 },
          leadChanges: [],
          biggestJump: null,
        },
        null,
        COLORS,
      ),
    ).toBe(
      "Pace: no board moment; the race lead never changes; biggest walk jump: none; the longest quiet run plies 0-9 (10 plies)",
    );
    // One moment is singular (task b5d80200); 2+ changes are counted.
    expect(
      paceLine(
        {
          moments: [7],
          longestQuiet: null,
          leadChanges: [],
          biggestJump: null,
        },
        null,
        COLORS,
      ).startsWith("Pace: 1 board moment; the first at 4... (ply 7)"),
    ).toBe(true);
    expect(
      paceLine(
        {
          moments: [3, 8],
          longestQuiet: null,
          leadChanges: [3, 8],
          biggestJump: null,
        },
        null,
        COLORS,
      ),
    ).toContain("the race lead changes 2 times (plies 3, 8)");
  });

  test("seatColorsOf: the daily look's colours; a bot-vs-bot game has seat 1 red (Nil, 2026-11-22)", () => {
    const { game } = loadFixture("qKeMIIRp");
    expect(seatColorsOf(game)).toEqual({ 1: "Blue", 2: "Red" });
    const bots = {
      ...game,
      seats: game.seats.map((x) => ({ ...x, kind: "official bot" as const })),
    };
    expect(seatColorsOf(bots)).toEqual({ 1: "Red", 2: "Blue" });
    const l = fixtureLabels("qKeMIIRp");
    expect(paceLine(l.pace, null, seatColorsOf(bots))).toContain(
      "biggest walk jump: Blue 3 -> 13 at ply 12 (move 7., by Red)",
    );
  });

  test("C69: the race lead on the board moments: wYcrCoxU once, ygV6K_tM 3 times", () => {
    // Nil discarded wYc (2026-11-15): "the game is not interesting enough".
    // One save (16), then the catch: the lead changes once.
    expect(fixtureLabels("wYcrCoxU").pace.leadChanges).toEqual([16]);
    // A trade: bro's save at 11, the bot's walls at 16, bro's trap at 25.
    expect(fixtureLabels("ygV6K_tM").pace.leadChanges).toEqual([11, 16, 25]);
  });

  test("C73 qKeMIIRp: the biggest walk jump is bro's ^c7 at 12 (3 -> 13), not the bot's +6 at 19", () => {
    const l = fixtureLabels("qKeMIIRp");
    expect(l.pace.biggestJump).toEqual({
      ply: 12,
      mover: 1,
      before: 3,
      after: 13,
    });
    expect(l.plies[19].label).toBe("punish");
    const { game } = loadFixture("qKeMIIRp");
    expect(paceLine(l.pace, null, seatColorsOf(game))).toContain(
      "biggest walk jump: Red 3 -> 13 at ply 12 (move 7., by Blue)",
    );
  });

  test("paceOf: the opening and the middle count as quiet runs", () => {
    // P1 wins the walk-only race after every ply but 5 (and 10, no moment).
    const race = (lead: PlayerId) => ({
      before: { walks: { 1: 6, 2: 6 }, toMove: 1 as PlayerId },
      after: {
        walks: { 1: lead === 1 ? 4 : 8, 2: lead === 1 ? 8 : 4 },
        toMove: 1 as PlayerId,
      },
    });
    const at = (ply: number, label: "quiet" | "threat" | "blunder") => ({
      ply,
      mover: (ply % 2 === 0 ? 1 : 2) as PlayerId,
      label,
      tags: [],
      race: race([5, 10].includes(ply) ? 2 : 1),
    });
    const plies = Array.from({ length: 25 }, (_, i) =>
      at(i, [3, 5, 20].includes(i) ? "threat" : i === 10 ? "blunder" : "quiet"),
    );
    expect(paceOf(plies)).toEqual({
      moments: [3, 5, 20],
      longestQuiet: { from: 6, to: 19 },
      leadChanges: [5, 20],
      // P1's walls at ply 0 make P2's walk 6 -> 8; later +2s tie, the earlier wins.
      biggestJump: { ply: 0, mover: 1, before: 6, after: 8 },
    });
    expect(paceOf(plies.slice(0, 3)).longestQuiet).toEqual({ from: 0, to: 2 });
  });

  test("l2fZ3oxY: the first cat step onto its own mouse (the setup's path) is no huh", () => {
    // a7 -> b7, walk 6 -> 5; the engine's best move makes the same step.
    expect(fixtureLabels("l2fZ3oxY").plies[0].huh).toBeUndefined();
  });

  test("2_S7mz__ 1: a cat step onto its own mouse with the mover's own wall is no huh", () => {
    // >d6.Cg6: the step alone is 6 -> 5; the wall >d6 makes the move 6 -> 7.
    const { game, engine } = loadFixture("2_S7mz__");
    const facts = gameFacts(game, engine, null, null);
    const cat = facts.plies[1].hunts.find(
      (h) => h.hunter.player === 2 && h.hunter.type === "cat",
    )!;
    expect([cat.before, cat.afterSteps, cat.after]).toEqual([6, 5, 7]);
    expect(labelGame(facts).plies[1].huh).toBeUndefined();
  });

  test("qbh10ebA: a cat that passes its own mouse on its way to the prey is no huh", () => {
    const p = fixtureLabels("qbh10ebA").plies[21];
    expect(p.huh).toBeUndefined();
    expect(p.destroys).toBe(true);
  });

  test("C32 PnGQWON1: the bot's cat beside the mouse at 13 and 19 is a threat; 20 saves", () => {
    const l = fixtureLabels("PnGQWON1");
    expect(l.plies[13].tags).toContain("threat");
    expect(l.plies[19].label).toBe("threat");
    expect(l.plies[20].tags).toContain("save");
  });

  test("C36: opening walls the other side matched are no moment; the deciding move is", () => {
    const y = fixtureLabels("YGlYwnRu");
    expect(isMoment(y.plies[4])).toBe(false);
    expect(isMoment(y.plies[21])).toBe(true);
    expect(isMoment(fixtureLabels("9L8BLuex").plies[8])).toBe(false);
    expect(isMoment(fixtureLabels("G0Oa_TzU").plies[11])).toBe(false);
  });

  describe("a detour above the engine's ceiling (the Director, 2026-12-28)", () => {
    const { game, engine } = loadFixture("g0lamky7");
    /** g0lamky7 with win chances for bro (P1) round ply 26. */
    const at26 = (before: number, after: number) => {
      const facts = gameFacts(game, engine, null, null);
      facts.plies[26].engine = {
        ...facts.plies[26].engine!,
        before,
        after,
        delta: after - before,
      };
      return labelGame(facts).plies[26].label;
    };

    test("g0lamky7 26: the walls throw a near cat from 3 to 9 steps, a detour at 97%", () => {
      const p = fixtureLabels("g0lamky7").plies[26];
      expect(p.race.before.walks[2]).toBe(3);
      expect(p.race.after.walks[2]).toBe(9);
      expect(p.raceGain).toBe(4);
      expect(p.label).toBe("detour");
    });

    test("below the ceiling the engine decides, and a move that costs more than its noise is none", () => {
      expect(at26(0.94, 0.94)).toBe("detour");
      expect(at26(0.92, 0.94)).toBe("quiet");
      expect(at26(0.8, 0.9)).toBe("detour");
      expect(at26(0.99, 0.9)).toBe("quiet");
    });

    test("yZ87-hUg 11: a gain of 2 at 100% stays a wall-war move", () => {
      const p = fixtureLabels("yZ87-hUg").plies[11];
      expect(p.raceGain).toBe(2);
      expect(p.label).toBe("quiet");
      expect(p.tags).toContain("detour");
    });

    test("a far cat stays quiet at the ceiling, whatever the gain", () => {
      const facts = gameFacts(game, engine, null, null);
      // The same move, with the cat 7 steps away before it and 13 after it.
      for (const [ply, when] of [
        [25, "after"],
        [26, "before"],
        [26, "after"],
        [27, "before"],
        [27, "after"],
        [28, "before"],
      ] as const) {
        const cat = facts.plies[ply].hunts.find((h) => h.hunter.player === 2)!;
        cat[when] = (cat[when] ?? 0) + 4;
      }
      const p = labelGame(facts).plies[26];
      expect(p.race.before.walks[2]).toBe(7);
      expect(p.raceGain).toBe(4);
      expect(p.label).toBe("quiet");
    });
  });

  test("C37 YGlYwnRu 24: the bot's cat stopped by its own wall; nothing ends", () => {
    const l = fixtureLabels("YGlYwnRu");
    expect(l.plies[24].label).toBe("standoff");
    expect(l.plies[24].tags).toContain("own-wall");
    expect(l.plies[24].tags).not.toContain("capture");
    expect(l.plies[24].tags).not.toContain("blunder");
  });
});

describe("CASES from C46 on: what a move means (2026-11-04)", () => {
  test("C46 z5S6UPIi: plies 0-14 hold only engine verdicts (blunders), no board moment", () => {
    const l = fixtureLabels("z5S6UPIi");
    const early = l.plies.filter((p) => p.ply <= 14 && p.label !== "quiet");
    expect(early.length).toBeGreaterThan(0);
    for (const p of early) expect(["blunder", "turn"]).toContain(p.label);
  });

  test("C47 FTFHyntE 31: a catch at walk 2 is a huh the board does not show", () => {
    const l = fixtureLabels("FTFHyntE");
    expect(l.plies[31].huh).toEqual({
      kind: "missed-capture",
      walk: 2,
      shown: false,
    });
  });

  test("C47 qKtSFAbX 76-80: a cat beside the mouse that does not take it is shown", () => {
    const l = fixtureLabels("qKtSFAbX");
    expect(l.plies[74].huh?.shown).toBe(false);
    for (const ply of [76, 78, 80]) {
      expect(l.plies[ply].huh).toEqual({
        kind: "missed-capture",
        walk: 1,
        shown: true,
      });
    }
  });

  test("C28/C47 NxKhTj4H 3: a cat on its own mouse is shown", () => {
    expect(fixtureLabels("NxKhTj4H").plies[3].huh?.shown).toBe(true);
  });

  test("C45 X-TQBFZA 13: a gift only the strip shows is no shown missed punish", () => {
    const l = fixtureLabels("X-TQBFZA");
    expect(l.plies[13].tags).toContain("missed-punish");
    expect(l.plies[13].missedPunishShown).toBe(false);
  });

  test("a missed punish with the mover's cat beside an animal is shown", () => {
    const l = labels([
      { w1: [8, 8], w2: [4, 1], wc: [0.7, 0.2] },
      // P2 moves: its cat (hunt 2) stands 1 from P1's mouse, and it blunders.
      { w1: [8, 8], w2: [1, 1], wc: [0.8, 0.3] },
    ]);
    expect(l.plies[1].tags).toContain("missed-punish");
    expect(l.plies[1].missedPunishShown).toBe(true);
  });

  test("C49 Sz58lFo0 20: the bot's walls take the guest's walk 13 -> 35: destroys", () => {
    const l = fixtureLabels("Sz58lFo0");
    expect(l.plies[20].destroys).toBe(true);
    expect(l.plies.filter((p) => p.destroys).map((p) => p.ply)).toEqual([20]);
    // A closed trap destroys too.
    expect(fixtureLabels("JbpdRM9D").plies[20].destroys).toBe(true);
  });
});

describe("C74 rtciBs9j: the same trap, both sides", () => {
  test("both 2 -> 8 boxes are punishes of a blunder, the cost shown", () => {
    const l = fixtureLabels("rtciBs9j");
    for (const [blunder, box] of [
      [16, 17],
      [29, 30],
    ]) {
      expect(l.plies[blunder].tags).toContain("blunder");
      expect(l.plies[box].label).toBe("punish");
      expect([l.plies[box].focus.before, l.plies[box].focus.after]).toEqual([
        2, 8,
      ]);
      expect(l.links).toContainEqual({
        kind: "blunder-punish",
        from: blunder,
        to: box,
        costShown: true,
      });
    }
  });
});

describe("missed wins (C78, the puzzle ending)", () => {
  test("EDP5pYum: the bot's 3-turn win at 38 is confirmed, the one at 28 is not", () => {
    const l = fixtureLabels("EDP5pYum");
    expect(l.missedWins.map((m) => m.ply)).toEqual([28, 38]);
    const [m28, m38] = l.missedWins;
    expect(m38).toMatchObject({
      mover: 1,
      played: "Cg2",
      winTurn: 3,
      confirmed: true,
    });
    // The deep check puts the move at 39%, above the 30% bar.
    expect(m28.confirmed).toBe(false);
    expect(m28.deep?.after).toBe(0.389);
  });

  test("u6D6S_f_: P2's missed win is the mover's own chance, not flipped", () => {
    const l = fixtureLabels("u6D6S_f_");
    expect(l.missedWins).toHaveLength(1);
    expect(l.missedWins[0]).toMatchObject({
      ply: 47,
      mover: 2,
      confirmed: true,
      winTurn: 3,
    });
    expect(l.missedWins[0].before).toBeGreaterThanOrEqual(0.9);
  });

  test("with no deep check the verdict is unknown, not false", () => {
    const { game, engine } = loadFixture("EDP5pYum");
    const l = labelGame(gameFacts(game, engine, null, null));
    expect(l.missedWins.map((m) => [m.ply, m.confirmed])).toEqual([
      [28, null],
      [38, null],
    ]);
  });

  test("the bar: 90% before, 50% after, and no win in this turn", () => {
    const l = labels([
      // P1 at 95% plays a move that drops to 20%: a missed win.
      { w1: [5, 5], w2: [6, 6], wc: [0.95, 0.2] },
      // P2's cat is 2 from the mouse: a one-turn win, no puzzle.
      { w1: [5, 5], w2: [2, 3], wc: [0.95, 0.2] },
      // 89% before is not enough.
      { w1: [5, 5], w2: [6, 6], wc: [0.89, 0.1] },
      // 51% after is not a loss of the win.
      { w1: [6, 6], w2: [5, 5], wc: [0.95, 0.51] },
    ]);
    expect(l.missedWins.map((m) => m.ply)).toEqual([0]);
  });

  test("the line names each verdict, and none", () => {
    const colors = { 1: "Blue", 2: "Red" } as const;
    expect(missedWinLine([], colors)).toBe("Missed wins: none");
    expect(missedWinLine(fixtureLabels("EDP5pYum").missedWins, colors)).toBe(
      "Missed wins: ply 28 (move 15., Blue) 95% -> 42%, not confirmed (deep 95% -> 39%, no win for Blue in 3 turns); ply 38 (move 20., Blue) 98% -> 0%, confirmed: a 3-turn win",
    );
    const { game, engine } = loadFixture("u6D6S_f_");
    expect(
      missedWinLine(
        labelGame(gameFacts(game, engine, null, null)).missedWins,
        colors,
      ),
    ).toBe(
      "Missed wins: ply 47 (move 24..., Red) 95% -> 7%, not checked (--deep)",
    );
  });

  test("the deep engine is PuzzleBot's at 20000 samples, with no losing fallback", () => {
    const config = {
      engineCommands: {
        "dw-puzzle":
          "../e --model m.trt --samples 5000 --parallel_samples 128 --losing_fallback --losing_fallback_eval -0.9",
      },
    } as unknown as ConfigFile;
    expect(deepCommand(config)).toBe(
      "../e --model m.trt --samples 20000 --parallel_samples 128",
    );
  });
});

describe("cycle 8 cases (C79, C82-C84)", () => {
  test("C79 _T3d_YPz: the approved story's beats (a save, the trap that seals it, the capture)", () => {
    const l = fixtureLabels("_T3d_YPz");
    expect([21, 25, 33, 35].map((p) => l.plies[p].label)).toEqual([
      "save",
      "trap-closes",
      "trap-closes",
      "capture",
    ]);
    expect(l.links).toEqual([
      { kind: "threat-save", from: 20, to: 21 },
      { kind: "sealed-capture", from: 25, to: 35 },
    ]);
  });

  test("C82 6eLdTxTn: ply 23, the knock, is a standoff of the winner", () => {
    const l = fixtureLabels("6eLdTxTn");
    expect(l.plies[23]).toMatchObject({ mover: 2, label: "standoff" });
  });

  test("C83 c6KnUshV: the winner's shown huh 2 plies before the capture is a missed one-turn capture, no puzzle", () => {
    const l = fixtureLabels("c6KnUshV");
    expect(l.plies[28]).toMatchObject({
      mover: 1,
      label: "quiet",
      huh: { kind: "missed-capture", walk: 1, shown: true },
    });
    expect(isBoardMoment(l.plies[28])).toBe(true);
    expect(l.plies[30].label).toBe("capture");
    expect(l.missedWins.map((m) => m.ply)).not.toContain(28);
  });

  test("C84 g1JRpajK: a quiet move with a detour tag is no moment", () => {
    const l = fixtureLabels("g1JRpajK");
    for (const p of [13, 15, 19, 21]) {
      expect(l.plies[p].label).toBe("quiet");
      expect(l.plies[p].tags).toContain("detour");
      expect(isMoment(l.plies[p])).toBe(false);
      expect(isBoardMoment(l.plies[p])).toBe(false);
    }
  });
});

describe("the forced-win line agrees with the stored search (cycle 8, the 11-26 table)", () => {
  // [ply, side to move, turns, winning count, played verdict, the
  // C87 puzzle gate: the mover's win chance before -> after the move]
  const fail = "puzzle FAIL (no risk: still winning after the move)";
  const table: Record<
    string,
    [number, string, number, number, "lost" | "delayed", string][]
  > = {
    EDP5pYum: [
      [
        38,
        "Red",
        3,
        1,
        "lost",
        "win chance 98% -> 0%, puzzle PASS (the move cost the win)",
      ],
    ],
    _T3d_YPz: [[29, "Blue", 3, 1, "lost", `win chance 94% -> 93%, ${fail}`]],
    qKeMIIRp: [
      [37, "Red", 3, 1, "lost", `win chance 94% -> 96%, ${fail}`],
      [39, "Red", 2, 1, "delayed", `win chance 99% -> 100%, ${fail}`],
    ],
    // Nil, 2026-11-27 on ply 14: "red is clearly winning, there's no risk".
    KqbeyXIF: [
      [14, "Red", 2, 1, "lost", `win chance 97% -> 97%, ${fail}`],
      [16, "Red", 3, 3, "lost", `win chance 96% -> 98%, ${fail}`],
    ],
  };
  const words = {
    lost: "lost it",
    delayed: "delayed it (still wins in 3)",
  } as const;

  for (const [id, rows] of Object.entries(table)) {
    test(`${id}: plies ${rows.map((r) => r[0]).join(", ")}`, () => {
      const { game, engine, deep, forced } = loadFixture(id);
      if (!forced) throw new Error(`fixture ${id} has no forced search`);
      expect(forced).toHaveLength(game.moves.length);
      const line = forcedWinLine(
        gameFacts(game, engine, deep ?? null, forced),
        seatColorsOf(game),
      );
      // The line names exactly the table's plies, and nothing is unknown.
      expect([...line.matchAll(/ply (\d+) \(move/g)].map((m) => +m[1])).toEqual(
        rows.map((r) => r[0]),
      );
      expect(line).not.toContain("not known");
      expect(line).not.toContain("time cap");
      // One part a ply; the tail counts the plies searched.
      expect(line).toEndWith(
        ` (${game.moves.length} of ${game.moves.length} plies searched)`,
      );
      const parts = line
        .replace(/^Forced wins: /, "")
        .replace(/ \(\d+ of \d+ plies searched\)$/, "")
        .split(/; (?=ply \d+ \(move)/);
      expect(parts).toHaveLength(rows.length);
      rows.forEach(([ply, name, turns, count, verdict, gate], i) => {
        const f = forced.find((x) => x.ply === ply);
        if (!f) throw new Error(`no stored search at ply ${ply}`);
        expect(f).toMatchObject({
          turns,
          winningCount: count,
          playedVerdict: verdict,
          countCapped: false,
          timedOut: false,
        });
        const winning = f.winning ?? [];
        expect(winning).toHaveLength(count);
        expect(parts[i]).toBe(
          `ply ${ply} (move ${siteMove(ply)}, ${name} to move) a ${turns}-turn win, ${count} of ${f.legalCount} first moves win (${winning.join(", ")}); played ${f.played}: ${words[verdict]}; ${gate}`,
        );
      });
    });
  }
});

describe("the C87 puzzle gate (Nil, 2026-11-27: a real risk of losing)", () => {
  const edp = () => {
    const { game, engine, deep, forced } = loadFixture("EDP5pYum");
    return {
      facts: gameFacts(game, engine, deep ?? null, forced!),
      forced: forced!,
    };
  };

  test("the bar is the played move only: 50% or less after it", () => {
    const { facts, forced } = edp();
    const f38 = forced.find((f) => f.ply === 38)!;
    expect(puzzleGate(facts, f38)).toMatchObject({ pass: true, why: "drop" });
    // The bot (P1) lost this game, but a move of it that stayed above 50%
    // is no puzzle: the loss came from another move (KL-hqILb 12, 97% -> 93%).
    const high = facts.plies.find(
      (p) => p.mover === 1 && p.engine!.after > PUZZLE_RISK_AFTER,
    )!;
    expect(facts.winner).toBe(2);
    expect(puzzleGate(facts, { ...f38, ply: high.ply })).toMatchObject({
      pass: false,
      why: "still winning",
    });
  });

  test("with no engine scores the gate is not known, never a pass", () => {
    const { game, deep, forced } = loadFixture("EDP5pYum");
    const facts = gameFacts(game, null, deep ?? null, forced!);
    const f38 = forced!.find((f) => f.ply === 38)!;
    expect(puzzleGate(facts, f38)).toEqual({ known: false });
    expect(forcedWinLine(facts, seatColorsOf(game))).toContain(
      "lost it; puzzle not known (no engine scores)",
    );
  });
});

describe("cycle 9 cases (C85, C87)", () => {
  test("C85 Rfk8_nWJ: bro's losing step (19), then the bot walls both open spots (20: 3 -> 11), cost shown", () => {
    const l = fixtureLabels("Rfk8_nWJ");
    expect(l.plies[19]).toMatchObject({ mover: 2, label: "turn" });
    expect(l.plies[19].tags).toContain("blunder");
    expect(l.plies[20]).toMatchObject({ mover: 1, label: "punish" });
    expect([l.plies[20].focus.before, l.plies[20].focus.after]).toEqual([
      3, 11,
    ]);
    expect(l.links).toContainEqual({
      kind: "blunder-punish",
      from: 19,
      to: 20,
      costShown: true,
    });
  });

  test("C87 AGrQGHWG: bro's missed forced wins at 24 and 26 are no puzzle (still winning)", () => {
    const { game, engine, forced } = loadFixture("AGrQGHWG");
    const facts = gameFacts(game, engine, null, forced!);
    for (const ply of [24, 26]) {
      const f = forced!.find((x) => x.ply === ply)!;
      expect(f).toMatchObject({ mover: 1, turns: 3, winningCount: 1 });
      expect(f.playedVerdict).toBe("lost");
      expect(puzzleGate(facts, f)).toMatchObject({ pass: false });
    }
  });
});

describe("the forced search skips a ply where no puzzle can pass (cycle 9)", () => {
  test("puzzlePlies keeps exactly the plies at 50% or less after the move", () => {
    const { game, engine } = loadFixture("EDP5pYum");
    const facts = gameFacts(game, engine, null, null);
    const kept = puzzlePlies(facts);
    expect(kept).toContain(38);
    for (const [ply, p] of facts.plies.entries())
      expect(kept.includes(ply)).toBe(p.engine!.after <= PUZZLE_RISK_AFTER);
    // Every stored forced win that passes the gate is on a kept ply.
    const { forced } = loadFixture("EDP5pYum");
    const withForced = gameFacts(game, engine, null, forced!);
    for (const f of forced!) {
      const g = puzzleGate(withForced, f);
      if (f.turns !== null && g.known && g.pass) expect(kept).toContain(f.ply);
    }
  });

  test("with no engine scores every ply is searched", () => {
    const { game } = loadFixture("EDP5pYum");
    expect(puzzlePlies(gameFacts(game, null, null, null))).toHaveLength(
      game.moves.length,
    );
  });

  test("the line counts the skipped plies, and a skipped ply is never a missed win", () => {
    const { game, engine, forced } = loadFixture("EDP5pYum");
    const facts0 = gameFacts(game, engine, null, null);
    const kept = new Set(puzzlePlies(facts0));
    const stored = forced!.filter((f) => kept.has(f.ply));
    const line = forcedWinLine(
      gameFacts(game, engine, null, stored),
      seatColorsOf(game),
    );
    const skipped = game.moves.length - kept.size;
    expect(skipped).toBeGreaterThan(0);
    expect(line).toContain("ply 38 (move 20.");
    expect(line).toEndWith(
      `(${kept.size} of ${game.moves.length} plies searched; ${skipped} skipped: the mover stays above 50% after the move, no puzzle (C87))`,
    );
  });
});

describe("pick marks: the known pick rules a game fails before any script (cycle 10)", () => {
  const marksOf = (id: string, withForced = true) => {
    const { game, engine, deep, forced } = loadFixture(id);
    const facts = gameFacts(
      game,
      engine,
      deep ?? null,
      withForced ? (forced ?? null) : null,
    );
    return pickMarks(facts, labelGame(facts));
  };

  test("C83 c6KnUshV: the winner's shown huh 3 plies before the end is out; Nil's seat is a side", () => {
    const m = marksOf("c6KnUshV");
    // Nil vs a member: two humans, information only (the story test).
    expect(m).toEqual({
      winnerHuhAtEnd: [28],
      walkAways: [],
      freeWins: [28],
      twoHumans: true,
      puzzles: null,
      ending: { kind: "run-trap", cell: "h5", loserWalk: 2 },
      repeats: null,
      skeleton: {
        sealWalls: { loser: 0, winner: 1 },
        loserRaced: true,
        families: ["race"],
        walkBack: null,
        siege: null,
        wallDuel: null,
      },
      givenAway: null,
      leftAtEnd: null,
    });
    expect(pickMarkLine(m)).toBe(
      "Pick marks: OUT: the winner's shown huh at 28, near the end (C83); a free win ignored at 28 (C100); two humans: the C83 (1) story test (one simple line, one protagonist); ending: run-trap at h5, photo finish (the loser's walk 2); walls on the caught mouse's cell: the loser's 0, the winner's 1; the loser races at the end (no wall); C84 family: race; puzzle: not searched (--forced)",
    );
  });

  test("no approved video of the fixtures is marked out", () => {
    for (const id of [
      "Rfk8_nWJ",
      "AGrQGHWG",
      "_T3d_YPz",
      "6eLdTxTn",
      "KqbeyXIF",
      "EDP5pYum",
      "qKeMIIRp",
    ]) {
      const m = marksOf(id);
      expect([id, m.winnerHuhAtEnd, m.twoHumans, m.walkAways]).toEqual([
        id,
        [],
        false,
        [],
      ]);
    }
  });

  test("C87: the puzzle mark lists only the plies that pass the gate", () => {
    expect(marksOf("EDP5pYum").puzzles).toEqual([38]);
    expect(marksOf("KqbeyXIF").puzzles).toEqual([]);
    expect(pickMarkLine(marksOf("EDP5pYum"))).toBe(
      "Pick marks: OUT: the loser gives the game away at ply 38 (move 20.), 98% -> 0%: the cat is 2 steps from its mouse, and a step or a wall could stop the catch (best Mb2.Ch2) (C28); ending: start-catch at b3, photo finish (the loser's walk 1); the loser races at the end (no wall); C84 family: race; puzzle: ply 38 passes (C87)",
    );
    expect(pickMarkLine(marksOf("KqbeyXIF"))).toBe(
      "Pick marks: no rule fails; ending: run-trap at h3; walls on the caught mouse's cell: the loser's 1, the winner's 0; puzzle: none passes (C87)",
    );
  });

  test("C83 (1): two humans in any mix are information, never OUT; a bot seat clears it (the Director, 2026-12-04)", () => {
    const { game, engine } = loadFixture("EDP5pYum");
    const seats = (
      a: [string, SeatKind],
      b: [string, SeatKind],
    ): SemanticGame["seats"] =>
      [a, b].map(([name, kind], i) => ({ playerOrder: i + 1, kind, name }));
    const marks = (g: SemanticGame) =>
      pickMarks(
        gameFacts(g, engine, null, null),
        labelGame(gameFacts(g, engine, null, null)),
      );
    const humans: [string, SeatKind][][] = [
      [
        ["Red player", "member"],
        ["Blue player", "member"],
      ],
      [
        ["Guest A", "guest"],
        ["Guest B", "guest"],
      ],
      [
        ["Red player", "member"],
        ["Guest B", "guest"],
      ],
      [
        ["nil", "nil"],
        ["Red player", "member"],
      ],
    ];
    for (const [a, b] of humans) {
      const m = marks({ ...game, seats: seats(a, b) });
      expect(m.twoHumans).toBe(true);
      expect(pickMarkLine(m)).toContain("; two humans: the C83 (1) story test");
    }
    // A human vs a bot, and bot vs bot (C81): no mark.
    expect(marks(game).twoHumans).toBe(false);
    expect(
      marks({
        ...game,
        seats: seats(
          ["Normal Bot", "official bot"],
          ["Superhuman Bot", "official bot"],
        ),
      }).twoHumans,
    ).toBe(false);
  });
});

describe("a game with every ply skipped says 0 searched, not 'not searched' (VR1 N2, cycle 9)", () => {
  test("the mover above 50% after every move: 0 of M searched, M skipped", () => {
    const { game, engine } = loadFixture("EDP5pYum");
    // Every move leaves its mover at 75%: the chance swings each ply.
    const swing = {
      ...engine,
      evaluationsP1: engine.evaluationsP1.map((_, i) =>
        i % 2 === 1 ? 0.5 : -0.5,
      ),
    };
    const facts = gameFacts(game, swing, null, []);
    expect(puzzlePlies(facts)).toEqual([]);
    const n = game.moves.length;
    expect(forcedWinLine(facts, seatColorsOf(game))).toBe(
      `Forced wins: none missed (0 of ${n} plies searched; ${n} skipped: the mover stays above 50% after the move, no puzzle (C87))`,
    );
  });
});

describe("C90: a cat that walks away from the mouse is a shown huh, and an INFO mark", () => {
  test("3itYGlon 34 and 36: bro's cat steps away (2 -> 4, then 4 -> 6) with Cd1 a capture at 34", () => {
    const l = fixtureLabels("3itYGlon");
    expect(l.plies[34]).toMatchObject({
      mover: 1,
      huh: { kind: "walk-away", walk: 2, shown: true },
    });
    expect(l.plies[36]).toMatchObject({
      mover: 1,
      huh: { kind: "walk-away", walk: 4, shown: true },
    });
    expect(isBoardMoment(l.plies[34])).toBe(true);
  });

  test("the walk-away is INFO; the free win at 34 is OUT (C100); the puzzle at 23 passes", () => {
    const { game, engine, forced } = loadFixture("3itYGlon");
    const facts = gameFacts(game, engine, null, forced!);
    const m = pickMarks(facts, labelGame(facts));
    expect(m).toMatchObject({
      winnerHuhAtEnd: [],
      walkAways: [34, 36],
      freeWins: [34],
      puzzles: [23],
    });
    expect(pickMarkLine(m)).toBe(
      "Pick marks: OUT: a free win ignored at 34 (C100); a cat walks away from the mouse at 34, 36: the story must name it (C90); ending: run-trap at d1; walls on the caught mouse's cell: the loser's 0, the winner's 1; C84 family: save-then-hunt; puzzle: ply 23 passes (C87)",
    );
    // C100 (Nil, 2026-12-13): the free win puts the game out; the walk-away
    // alone stays information.
    expect(marksOut(m)).toBe(true);
    expect(marksOut({ ...m, freeWins: [] })).toBe(false);
  });

  test("a missed capture at walk 1 stays missed-capture (the C83 end), not walk-away", () => {
    expect(fixtureLabels("c6KnUshV").plies[28].huh).toEqual({
      kind: "missed-capture",
      walk: 1,
      shown: true,
    });
  });

  test("a walk-away by the winner at the very end is INFO, not the C83 OUT", () => {
    const { game, engine, forced } = loadFixture("3itYGlon");
    // Cut the game after ply 36 with bro the winner: the walk-away is then
    // in the last 6 plies.
    const cut = { ...game, moves: game.moves.slice(0, 38) };
    const e = {
      ...engine,
      evaluationsP1: engine.evaluationsP1.slice(0, 39),
      bestMoves: engine.bestMoves.slice(0, 39),
    };
    const facts = gameFacts(
      cut,
      e,
      null,
      forced!.filter((f) => f.ply < 38),
    );
    const m = pickMarks(facts, labelGame(facts));
    expect(m.walkAways).toEqual([34, 36]);
    expect(m.winnerHuhAtEnd).toEqual([]);
  });
});

describe("a lab game names no game page (Wall Game PM, 2026-12-06)", () => {
  test("the report says LAB and has no wallgame.io game link; a site game keeps its link", () => {
    const { game, engine } = loadFixture("EDP5pYum");
    const table = (g: SemanticGame) => {
      const facts = gameFacts(g, engine, null, null);
      return renderTable({
        facts,
        labels: labelGame(facts),
        sentences: null,
        seen: null,
      });
    };
    const lab = table({ ...game, gameId: "lab-2026-12-06-1", source: "lab" });
    expect(lab).toContain("LAB game (our bots on the 4090");
    expect(lab).not.toContain("wallgame.io/game/");
    expect(table(game)).toContain("https://wallgame.io/game/EDP5pYum");
  });
});

describe("cycle 13: the ending kind in the pick marks (Wall Game PM, 2026-12-08)", () => {
  // JdaGuxjr and SVajYqfw have no engine data: the ending needs the board only.
  const endingOf = (id: string, change?: Partial<SemanticGame>) => {
    const { game, engine } = JSON.parse(
      readFileSync(new URL(`fixtures/${id}.json`, import.meta.url), "utf8"),
    ) as { game: SemanticGame; engine: EngineData | null };
    const facts = gameFacts({ ...game, ...change }, engine, null, null);
    return pickMarks(facts, labelGame(facts)).ending;
  };

  test("lab-2026-12-06-15 (C95): a trap on a mouse that never left a1, P1's cat 2 short: start-trap, photo finish", () => {
    expect(endingOf("lab-2026-12-06-15")).toEqual({
      kind: "start-trap",
      cell: "a1",
      loserWalk: 2,
    });
    expect(endingWords(endingOf("lab-2026-12-06-15"))).toBe(
      "ending: start-trap at a1, photo finish (the loser's walk 2)",
    );
  });

  test("a trap on a mouse that ran is run-trap (3itYGlon 44 -> 46, KqbeyXIF 20 -> 22)", () => {
    expect(endingOf("3itYGlon")).toEqual({
      kind: "run-trap",
      cell: "d1",
      loserWalk: 9,
    });
    expect(endingOf("KqbeyXIF")).toMatchObject({
      kind: "run-trap",
      cell: "h3",
    });
  });

  test("a capture with no trap before it: start-catch (AGrQGHWG) and run-catch (NxKhTj4H)", () => {
    expect(endingOf("AGrQGHWG")).toEqual({
      kind: "start-catch",
      cell: "h2",
      loserWalk: 4,
    });
    expect(endingOf("NxKhTj4H")).toMatchObject({
      kind: "run-catch",
      cell: "f5",
    });
  });

  test("VR1 N3: a trap that holds to the capture is a trap, however long the winner waits; one that opens again is a catch", () => {
    // JdaGuxjr: closes at 30, no answer after 32, 34 and 36, capture at 38.
    expect(endingOf("JdaGuxjr")).toEqual({
      kind: "run-trap",
      cell: "h1",
      loserWalk: 7,
    });
    // SVajYqfw: closes at 33, open again after 35, capture at 45.
    expect(endingOf("SVajYqfw")).toEqual({
      kind: "run-catch",
      cell: "b3",
      loserWalk: 3,
    });
  });

  test("Classic: a cat on its home cell is goal (y7wSIkpc 46, Ch1)", () => {
    expect(endingOf("y7wSIkpc")).toEqual({
      kind: "goal",
      cell: "h1",
      loserWalk: 8,
    });
  });

  test("an end that is no capture names only its reason", () => {
    expect(endingOf("Sz58lFo0")).toEqual({
      kind: "resignation",
      cell: null,
      loserWalk: null,
    });
    const { game } = loadFixture("AGrQGHWG");
    expect(
      endingOf("AGrQGHWG", { result: { ...game.result, reason: "timeout" } }),
    ).toEqual({ kind: "timeout", cell: null, loserWalk: null });
    expect(
      endingOf("AGrQGHWG", { result: { reason: "draw-agreement" } }),
    ).toEqual({ kind: "other", cell: null, loserWalk: null });
  });
});

describe("cycle 14: REPEAT names a recent video with the same-looking ending (Wall Game PM, 2026-12-10)", () => {
  const facts = (id: string) => {
    const { game, engine } = JSON.parse(
      readFileSync(new URL(`fixtures/${id}.json`, import.meta.url), "utf8"),
    ) as { game: SemanticGame; engine: EngineData | null };
    return gameFacts(game, engine, null, null);
  };
  const recentOf = (id: string, itemId: string, gameId = id): RecentEnding => {
    const f = facts(id);
    return {
      gameId,
      itemId,
      ending: pickMarks(f, labelGame(f)).ending,
      boardWidth: f.game.boardWidth,
      boardHeight: f.game.boardHeight,
    };
  };
  const marksWith = (id: string, recent: RecentEnding[] | null) => {
    const f = facts(id);
    return pickMarks(f, labelGame(f), recent);
  };

  test("a corner is the 2x2 block at each corner of the board, on 8x8 and on 6x6", () => {
    const at = (cell: string) => ({
      kind: "start-trap" as const,
      cell,
      loserWalk: 5,
    });
    expect(cornerEnding(at("a1"), 8, 8)).toBe(true);
    expect(cornerEnding(at("g1"), 8, 8)).toBe(true);
    expect(cornerEnding(at("h3"), 8, 8)).toBe(false);
    expect(cornerEnding(at("e5"), 8, 8)).toBe(false);
    expect(cornerEnding(at("e5"), 6, 6)).toBe(true);
    expect(
      cornerEnding({ kind: "resignation", cell: null, loserWalk: null }, 8, 8),
    ).toBe(false);
  });

  test("the same kind, photo finish and corner is a REPEAT (lab-2026-12-06-15, start-trap a1 walk 2, against itself as another game)", () => {
    const m = marksWith("lab-2026-12-06-15", [
      recentOf("lab-2026-12-06-15", "v-2026-12-04-1", "twinGame"),
    ]);
    expect(m.repeats).toEqual([
      { gameId: "twinGame", itemId: "v-2026-12-04-1" },
    ]);
    expect(pickMarkLine(m)).toContain(
      "ending: start-trap at a1, photo finish (the loser's walk 2), REPEAT of twinGame (v-2026-12-04-1) (C84)",
    );
  });

  test("the same kind and corner without the photo finish is no REPEAT (_T3d_YPz: start-trap a1, walk 6)", () => {
    const m = marksWith("lab-2026-12-06-15", [
      recentOf("_T3d_YPz", "v-2026-11-20-1"),
    ]);
    expect(m.repeats).toEqual([]);
    expect(pickMarkLine(m)).not.toContain("REPEAT");
  });

  test("two run-traps away from the corners repeat (3itYGlon d1 after KqbeyXIF h3, as at its pick)", () => {
    expect(
      marksWith("3itYGlon", [recentOf("KqbeyXIF", "v-2026-11-25-3")]).repeats,
    ).toEqual([{ gameId: "KqbeyXIF", itemId: "v-2026-11-25-3" }]);
  });

  test("a game is no REPEAT of its own item, and no list means no REPEAT part", () => {
    expect(
      marksWith("3itYGlon", [recentOf("3itYGlon", "v-2026-12-03-1")]).repeats,
    ).toEqual([]);
    const m = marksWith("3itYGlon", null);
    expect(m.repeats).toBeNull();
    expect(pickMarkLine(m)).not.toContain("REPEAT");
  });

  test("sameEnding reads each board's own size", () => {
    const e = { kind: "start-trap" as const, cell: "e5", loserWalk: 4 };
    const f = { kind: "start-trap" as const, cell: "a1", loserWalk: 4 };
    expect(
      sameEnding(e, { boardWidth: 6, boardHeight: 6 }, f, {
        boardWidth: 8,
        boardHeight: 8,
      }),
    ).toBe(true);
    expect(
      sameEnding(e, { boardWidth: 8, boardHeight: 8 }, f, {
        boardWidth: 8,
        boardHeight: 8,
      }),
    ).toBe(false);
  });
});

describe("cycle 14: recentEndings keeps the video items of the last 3 days (C84, C104)", () => {
  const { game } = loadFixture("lab-2026-12-06-15");
  const now = Date.parse("2026-12-11T11:35:00Z");
  const item = (
    id: string,
    state: string,
    postedAt?: string,
    updatedAt = "2026-12-10T00:00:00Z",
  ): StoredItem => ({
    id,
    state,
    updatedAt,
    candidate: { ...game, gameId: id, movesCount: game.moves.length },
    ...(postedAt && {
      posts: {
        youtube: { ok: true, at: postedAt },
        tiktok: { ok: true, at: "2026-12-10T12:00:00Z" },
        x: null,
      },
    }),
  });

  test("in review and approved items count at any age, posted ones for 3 days from the first post (C104); a draft or discarded item never (VR1 B1, N2)", () => {
    const r = recentEndings(
      [
        item("in-review", "finished"),
        item("approved", "approved"),
        item("old-review", "finished", undefined, "2026-12-05T11:00:00Z"),
        item("draft", "draft"),
        item("dropped", "discarded"),
        item("posted-2d", "posted", "2026-12-09T12:00:00Z"),
        item("posted-4d", "posted", "2026-12-07T12:00:00Z"),
      ],
      now,
    );
    expect(r.map((x) => x.itemId)).toEqual([
      "in-review",
      "approved",
      "old-review",
      "posted-2d",
    ]);
    expect(r[0]).toMatchObject({
      ending: { kind: "start-trap", cell: "a1", loserWalk: 2 },
      boardWidth: 8,
      boardHeight: 8,
    });
  });

  test("a video with no game (a real-board video) has no ending and does not stop the scan (v-2026-12-26-1)", () => {
    const r = recentEndings(
      [
        { ...item("real-board", "approved"), candidate: null },
        item("approved", "approved"),
      ],
      now,
    );
    expect(r.map((x) => x.itemId)).toEqual(["approved"]);
  });
});

describe("cycle 15: C99 reversed by C100, and the walk-in ending (VR1 N1 of cycle 13)", () => {
  test("yZ87-hUg 9 and 11: bro's cat 2 from the bot's mouse walls instead of eating; the free win is OUT (C100, Nil 2026-12-13)", () => {
    const { game, engine } = loadFixture("yZ87-hUg");
    const facts = gameFacts(game, engine, null, null);
    const labels = labelGame(facts);
    expect(labels.plies[9].huh).toMatchObject({
      kind: "missed-capture",
      walk: 2,
    });
    const m = pickMarks(facts, labels);
    expect(m.freeWins).toEqual([9, 11]);
    expect(marksOut(m)).toBe(true);
    expect(pickMarkLine(m)).toStartWith(
      "Pick marks: OUT: a free win ignored at 9, 11 (C100)",
    );
  });

  const marksOf = (id: string) => {
    const { game, engine } = loadFixture(id);
    const facts = gameFacts(game, engine, null, null);
    return pickMarks(facts, labelGame(facts));
  };

  test("6eLdTxTn 26 (C82, approved): the trapped mouse walks onto the cat at a3: walk-in after a held trap, information", () => {
    const m = marksOf("6eLdTxTn");
    expect(m.ending).toMatchObject({
      kind: "walk-in",
      cell: "a3",
      heldTrap: true,
    });
    expect(marksOut(m)).toBe(false);
    expect(pickMarkLine(m)).toContain(
      "ending: walk-in at a3, after a held trap",
    );
  });

  test("FL5LGP6a (C65, approved) and lab-2026-12-14-19: a walk-in after a held trap is not OUT (the Director, 2026-12-14)", () => {
    for (const id of ["FL5LGP6a", "lab-2026-12-14-19"]) {
      const m = marksOf(id);
      expect([id, m.ending.kind, m.ending.heldTrap, marksOut(m)]).toEqual([
        id,
        "walk-in",
        true,
        false,
      ]);
    }
  });

  test("d3iXESa1 22...: a box-in leaves 2 cells, no trap holds, and bro's mouse walks onto the cat at e4: OUT (C28)", () => {
    const m = marksOf("d3iXESa1");
    expect(m.ending).toMatchObject({
      kind: "walk-in",
      cell: "e4",
      heldTrap: false,
    });
    expect(marksOut(m)).toBe(true);
    expect(pickMarkLine(m)).toContain(
      "OUT: the loser's mouse walks onto the cat at e4 with no trap (C28)",
    );
  });
});

describe("cycle 16: the story skeleton (C84 families, the Director 2026-12-15/16)", () => {
  const skeletonOf = (id: string) => {
    const { game, engine } = JSON.parse(
      readFileSync(new URL(`fixtures/${id}.json`, import.meta.url), "utf8"),
    ) as { game: SemanticGame; engine: EngineData | null };
    const facts = gameFacts(game, engine, null, null);
    return pickMarks(facts, labelGame(facts)).skeleton;
  };

  test("the race family: lab-2026-12-09-10, a photo finish where the loser's last move (ply 22, Cg2) places no wall", () => {
    expect(skeletonOf("lab-2026-12-09-10")).toEqual({
      sealWalls: { loser: 0, winner: 0 },
      loserRaced: true,
      families: ["race"],
      walkBack: null,
      siege: null,
      wallDuel: null,
    });
  });

  test("the wall count: lab-2026-12-10-10, the loser's wall and the winner's one wall on the mouse's cell", () => {
    expect(skeletonOf("lab-2026-12-10-10")).toEqual({
      sealWalls: { loser: 1, winner: 1 },
      loserRaced: true,
      families: ["race"],
      walkBack: null,
      siege: null,
      wallDuel: null,
    });
  });

  test("the wall count: lab-2026-12-16-13, the loser's >g2 and ^g1 round its mouse at g2; own walls name no family (cycle 18)", () => {
    expect(skeletonOf("lab-2026-12-16-13")).toEqual({
      sealWalls: { loser: 2, winner: 0 },
      loserRaced: false,
      families: [],
      walkBack: null,
      siege: null,
      wallDuel: null,
    });
  });

  test("a walk-in never races: its last loser move is the walk onto the cat (6eLdTxTn, FL5LGP6a, lab-2026-12-14-19, d3iXESa1; VR1 N1)", () => {
    // No stored walk-in is a photo finish (2026-12-17: walks 7-30), so the
    // test sets the loser's walk to 2 to reach the guard.
    for (const id of [
      "6eLdTxTn",
      "FL5LGP6a",
      "lab-2026-12-14-19",
      "d3iXESa1",
    ]) {
      const { game, engine } = JSON.parse(
        readFileSync(new URL(`fixtures/${id}.json`, import.meta.url), "utf8"),
      ) as { game: SemanticGame; engine: EngineData | null };
      const facts = gameFacts(game, engine, null, null);
      const ending = pickMarks(facts, labelGame(facts)).ending;
      expect(ending.kind).toBe("walk-in");
      expect(
        storySkeleton(facts, labelGame(facts), { ...ending, loserWalk: 2 })
          ?.loserRaced,
      ).toBe(false);
    }
  });

  test("cycle 17: save-then-hunt, the kMg shape: kMgQlvpa 11 (1 -> 11) and 6rF9uQVH 12 (2 -> 14), then the saver's cat wins (the Director, 2026-12-18)", () => {
    expect(skeletonOf("kMgQlvpa")?.families).toEqual(["save-then-hunt"]);
    expect(skeletonOf("6rF9uQVH")?.families).toEqual(["save-then-hunt"]);
  });

  test("cycle 17: a walk-in after a held trap counts its walls on the cell where the mouse stood when the trap closed (lab-2026-12-17-31: a3, red's ^a2)", () => {
    expect(skeletonOf("lab-2026-12-17-31")).toEqual({
      sealWalls: { loser: 1, winner: 0 },
      loserRaced: false,
      families: [],
      walkBack: null,
      siege: null,
      wallDuel: null,
    });
  });

  test("cycle 17: race is a photo finish where the loser races, on a trap ending too (lab-2026-12-17-09, the Director 2026-12-18)", () => {
    expect(skeletonOf("lab-2026-12-17-09")?.families).toEqual(["race"]);
  });

  test("walk-back: a cat at 2 steps is walled out to 10, the same cat walks back and wins (lab-2026-12-24-44, the Director 2026-12-26)", () => {
    const s = skeletonOf("lab-2026-12-24-44");
    expect(s?.families).toEqual(["walk-back"]);
    expect(s?.walkBack).toEqual({ turn: 24, before: 2, after: 10, back: 37 });
  });

  test("no walk-back when the walled-out cat loses far away (kMgQlvpa 11: 1 -> 11)", () => {
    expect(skeletonOf("kMgQlvpa")?.walkBack).toBeNull();
  });

  test("siege: 5 of the loser's walls on one line, and the winner's cat goes round its end (3IDHT0zF, the Director 2026-12-26)", () => {
    const s = skeletonOf("3IDHT0zF");
    expect(s?.siege).toEqual({ line: ">c", walls: 5, round: 17 });
    expect(s?.families).toContain("siege");
  });

  test("no siege with 4 walls on the line, or when the cat goes through a gap in it", () => {
    const { game, engine } = JSON.parse(
      readFileSync(new URL("fixtures/3IDHT0zF.json", import.meta.url), "utf8"),
    ) as { game: SemanticGame; engine: EngineData | null };
    const facts = gameFacts(game, engine, null, null);
    const labels = labelGame(facts);
    const { ending } = pickMarks(facts, labels);
    const siegeOf = (plies: typeof facts.plies) =>
      storySkeleton({ ...facts, plies }, labels, ending)?.siege;
    expect(siegeOf(facts.plies)).not.toBeNull();
    expect(
      siegeOf(
        facts.plies.map((p) => ({
          ...p,
          walls: p.walls.filter((w) => w !== ">c1"),
        })),
      ),
    ).toBeNull();
    // The cat's step at 17 goes d8 -> c7, over the end at c6. With the line's
    // top wall at c8 the same step goes through the gap at c7.
    expect(
      siegeOf(
        facts.plies.map((p) => ({
          ...p,
          walls: p.walls.map((w) => (w === ">c6" ? ">c8" : w)),
        })),
      ),
    ).toBeNull();
  });

  test("wall duel: a mark and no family (lab-2026-12-19-41: 12, 15, 26; the Director 2026-12-26)", () => {
    const s = skeletonOf("lab-2026-12-19-41");
    expect(s?.wallDuel).toEqual([12, 15, 26]);
    expect(s?.families).toEqual(["save-then-hunt"]);
    expect(skeletonOf("lab-2026-12-24-44")?.wallDuel).toBeNull();
  });

  test("the pick line names the shape and its plies", () => {
    const line = (id: string) => {
      const s = skeletonOf(id);
      return s == null ? "" : skeletonWords(s);
    };
    expect(line("lab-2026-12-24-44")).toContain(
      "C84 family: walk-back (2 -> 10 at 24, back at 37)",
    );
    expect(line("3IDHT0zF")).toContain(
      "siege (5 walls on >c, the cat goes round at 17)",
    );
    expect(line("lab-2026-12-19-41")).toContain(
      "C84 family: save-then-hunt; wall duel (no family): big walls at 12, 15, 26",
    );
  });

  test("no capture, no skeleton (a resignation)", () => {
    const { game } = JSON.parse(
      readFileSync(
        new URL("fixtures/lab-2026-12-16-13.json", import.meta.url),
        "utf8",
      ),
    ) as { game: SemanticGame };
    const facts = gameFacts(
      { ...game, result: { winner: 1, reason: "resignation" } } as SemanticGame,
      null,
      null,
      null,
    );
    expect(pickMarks(facts, labelGame(facts)).skeleton).toBeNull();
  });
});

describe("C114 lab-2026-12-25-10: the approved story's beats (Nil, 2026-12-26: 'a master piece')", () => {
  const l = fixtureLabels("lab-2026-12-25-10");

  test("31: the bot's turn, with a threat in it; 32: one wall and one step punish, save and threaten; 34: the capture", () => {
    // The bot's own mistake: bro's chance goes from 4% to 95%.
    expect(l.plies[31].label).toBe("turn");
    expect(l.plies[31].tags).toContain("threat");
    expect(l.plies[31].race.after.walks[2]).toBe(1);
    expect(l.plies[32].label).toBe("punish");
    for (const tag of ["save", "threat", "strong-threat", "race-save"] as const)
      expect(l.plies[32].tags).toContain(tag);
    expect(l.plies[32].race.after.walks).toEqual({ 1: 2, 2: 3 });
    expect(l.plies[34].label).toBe("capture");
  });
});

describe("cycle 19: a mistake that leaves the mover's mouse in reach (2026-12-26)", () => {
  /**
   * P1 brings its cat to 2 from P2's mouse (ply 0); P2 moves its own cat
   * (ply 1); P1 takes the mouse (ply 2).
   */
  const gameWith = (first: Partial<PlySpec>, second: Partial<PlySpec> = {}) =>
    gameOf(
      [
        {
          w1: [4, 2],
          w2: [6, 6],
          wc: [0.1, 0.1],
          defence: "one-action",
          ...first,
        },
        { w1: [2, 2], w2: [6, 4], wc: [0.9, 0.05], ...second },
        { w1: [2, 0], w2: [4, 4], wc: [0.95, 1], end: true },
      ],
      1,
    );
  const left = (g: GameFacts) => labelGame(g).plies[1].left;

  test("the tag needs an answer that existed and a mouse still in reach", () => {
    expect(left(gameWith({}))).toEqual({
      hunter: { player: 1, type: "cat" },
      target: { player: 2, type: "mouse" },
      before: 2,
      after: 2,
      answer: "one-action",
    });
    expect(left(gameWith({ defence: "two-actions" }))?.answer).toBe(
      "two-actions",
    );
    // A trap: no turn could answer it, so leaving the mouse is no mistake.
    expect(left(gameWith({ defence: "no-answer" }))).toBeUndefined();
    // The mover could capture first.
    expect(left(gameWith({ defence: "wins-first" }))).toBeUndefined();
    // The move took the mouse out of reach (a mistake of another kind).
    expect(left(gameWith({}, { w1: [2, 6] }))).toBeUndefined();
  });

  test("a side that is lost anyway and races on makes no mistake (lab-2026-12-25-10 ply 33: 1% -> 0%)", () => {
    const l = labelGame(gameWith({}, { wc: [0.1, 0.02] }));
    expect(l.plies[1].left).toBeUndefined();
    expect(l.plies[1].tags).not.toContain("left-in-reach");
  });

  test("3IDHT0zF 24: the bot leaves its mouse 2 steps from the guest's cat, and the game is OUT (Nil, 2026-12-27)", () => {
    const { game, engine } = loadFixture("3IDHT0zF");
    const facts = gameFacts(game, engine, null, null);
    const l = labelGame(facts);
    expect(
      l.plies.filter((p) => p.tags.includes("left-in-reach")).map((p) => p.ply),
    ).toEqual([24]);
    const m = pickMarks(facts, l);
    expect(marksOut(m)).toBe(true);
    expect(m.givenAway).toMatchObject({ ply: 24, best: "^b2.^c2" });
    expect(pickMarkLine(m)).toContain(
      "Pick marks: OUT: the loser gives the game away at ply 24 (move 13.), 81% -> 1%: the cat is 2 steps from its mouse, and a step or a wall could stop the catch (best ^b2.^c2) (C28); ending:",
    );
    // The sentence gets the fact, and the image check its text.
    expect(factsOf(facts, l, 24).find((f) => f.id === "24.left")?.text).toBe(
      "Before this move Blue's cat was 2 steps from Red's mouse, close enough to take it on the next turn, and a step or a wall could keep it out of reach. After this move it is still 2 steps away: the move leaves Red's mouse in reach.",
    );
    expect(engineOnly(l.plies[24])).toBe(false);
    expect(
      claimOf({ facts, labels: l, sentences: null, seen: null }, 24),
    ).toContain("before the move and still after it, and the move does not");
  });

  /** The pick marks of a stored game, and their line. */
  const fixtureMarks = (gameId: string) => {
    const { game, engine } = loadFixture(gameId);
    const facts = gameFacts(game, engine, null, null);
    const m = pickMarks(facts, labelGame(facts));
    return { m, line: pickMarkLine(m) };
  };

  test("C115 C4oPAKAl 20: the bot is at 80%, walks past the guest's cat, and the game is OUT", () => {
    const { m, line } = fixtureMarks("C4oPAKAl");
    expect(m.givenAway).toMatchObject({ ply: 20, best: ">a4.^b4" });
    expect(marksOut(m)).toBe(true);
    expect(line).toContain("the loser gives the game away at ply 20");
  });

  test("C115 8i_AQQeh 27: lost anyway (2%), so not OUT, but the board looks like a gift", () => {
    const { m, line } = fixtureMarks("8i_AQQeh");
    expect(m.givenAway).toBeNull();
    expect(m.leftAtEnd).toMatchObject({ ply: 27, race: null });
    expect(marksOut(m)).toBe(false);
    expect(line).toContain("the loser, lost anyway (2% -> 0%) leaves its");
    expect(line).toContain("the board looks like a gift");
  });

  test.each([
    ["5Y3J5oTl", 19],
    ["lab-2026-12-25-10", 33],
  ])(
    "C118 %s %i: the loser's own cat is 1 step from its catch, a lost race and no gift",
    (gameId, ply) => {
      const { m, line } = fixtureMarks(gameId);
      expect(m.givenAway).toBeNull();
      expect(m.leftAtEnd).toMatchObject({
        ply,
        race: { target: { type: "mouse" }, walk: 1 },
      });
      expect(marksOut(m)).toBe(false);
      expect(line).toContain(
        "for now: a lost race, its own cat is 1 step from the winner's mouse (C118)",
      );
      expect(line).not.toContain("looks like a gift");
    },
  );

  test("C118: a gift stays OUT also when the loser races (C4oPAKAl 20: 3 -> 1)", () => {
    const { m, line } = fixtureMarks("C4oPAKAl");
    expect(m.givenAway?.race?.walk).toBe(1);
    expect(m.leftAtEnd).toBeNull();
    expect(line).not.toContain("a lost race");
  });

  test("gK5KaUDr: of two gifts the mark names the one that cost more (VR1, 2026-12-27)", () => {
    const { m } = fixtureMarks("gK5KaUDr");
    expect(m.givenAway?.ply).toBe(21);
    expect(marksOut(m)).toBe(true);
  });

  const marks = (g: GameFacts) => {
    const m = pickMarks(g, labelGame(g));
    return [m.givenAway?.ply ?? null, m.leftAtEnd?.ply ?? null, marksOut(m)];
  };
  const best = "^b2.^c2";

  test("cycle 22: a gift costs 15 points or more from 15% or more; else it is information", () => {
    const at = (wc: [number, number], first: Partial<PlySpec> = {}) =>
      marks(gameWith(first, { wc, best }));
    expect(at([0.9, 0.05])).toEqual([1, null, true]);
    // Not clearly ahead is enough (lab-2026-12-20-02: 30% -> 0%).
    expect(at([0.3, 0])).toEqual([1, null, true]);
    expect(at([0.16, 0])).toEqual([1, null, true]);
    // Lost anyway (8i_AQQeh 27: 2% -> 0%): the board looks the same.
    expect(at([0.14, 0])).toEqual([null, 1, false]);
    expect(at([0.4, 0.3])).toEqual([null, 1, false]);
    // A trap has no answer, so nothing is given away.
    expect(at([0.9, 0.05], { defence: "no-answer" })).toEqual([
      null,
      null,
      false,
    ]);
    // The engine plays the same move: no gift.
    expect(marks(gameWith({}, { wc: [0.9, 0.05] }))).toEqual([null, 1, false]);
  });

  test("cycle 22: the move before the last one counts too, a resignation has no catch", () => {
    // P2's bad dodge at 1 (gK5KaUDr 21: 73% -> 9%); the catch comes at 4.
    const later = (end: Partial<PlySpec>) =>
      gameOf(
        [
          { w1: [4, 2], w2: [6, 6], wc: [0.1, 0.1], defence: "one-action" },
          { w1: [2, 4], w2: [6, 6], wc: [0.73, 0.09], best },
          { w1: [4, 1], w2: [6, 6], wc: [0.91, 0.95], defence: "no-answer" },
          { w1: [1, 1], w2: [6, 4], wc: [0.05, 0] },
          { w1: [1, 0], w2: [4, 4], wc: [1, 1], ...end },
        ],
        1,
      );
    expect(marks(later({ end: true }))).toEqual([1, null, true]);
    // Still on the board, or a resignation: no catch, so no gift.
    expect(marks(later({})).slice(0, 2)).toEqual([null, null]);
  });

  test("cycle 22: the words of a side that is lost anyway", () => {
    const line = (wc: [number, number]) => {
      const g = gameWith({}, { wc, best });
      return pickMarkLine(pickMarks(g, labelGame(g)));
    };
    expect(line([0.02, 0])).toContain(
      "; the loser, lost anyway (2% -> 0%) leaves its mouse 2 steps from the cat at ply 1 (move 1...), where a step or a wall could stop the catch (best ^b2.^c2) for now: the board looks like a gift; puzzle:",
    );
    expect(line([0.4, 0.3])).toContain("; the loser (40% -> 30%) leaves its");
    // C118: 2 steps from its own catch is a race, 3 is none.
    const race = (w2: [number, number]) =>
      pickMarks(
        ...((g) => [g, labelGame(g)] as const)(
          gameWith({}, { w2, wc: [0.02, 0], best }),
        ),
      ).leftAtEnd?.race?.walk;
    expect(race([4, 2])).toBe(2);
    expect(race([5, 3])).toBeUndefined();
  });
});
