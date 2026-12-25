import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  Cell,
  CustomSetupStandardInitialState,
} from "../../shared/domain/game-types";
import { buildStandardInitialState } from "../../shared/domain/standard-setup";
import {
  catchOf,
  firstBlockedStep,
  huntPath,
  huntWalks,
  huntsFor,
  preyTypeOf,
  replayDistances,
  savesAt,
  videoWalk,
  videoWalkDots,
} from "./race-replay";

// 4x4, player 2 to move. P1's cat [0,0] is 3 steps from P2's mouse [0,3]
// along the top row; P2's cat [3,0] is 3 from P1's mouse [3,3].
const corridor: CustomSetupStandardInitialState = {
  pawns: {
    p1: { cat: [0, 0], mouse: [3, 3] },
    p2: { cat: [3, 0], mouse: [0, 3] },
  },
  walls: [],
  turn: { playerId: 2, actionsTaken: [] },
};

describe("huntPath", () => {
  test("walks the cells the counter counts, around the walls", () => {
    // >a4 and >a3 close the cat's right-hand edges at [0,0] and [1,0], so
    // it walks down two rows first: 2 down + 3 right + 2 up = 7.
    const { states } = replayDistances({
      variant: "standard",
      boardWidth: 4,
      boardHeight: 4,
      initialState: corridor,
      moves: [">a4.>a3"],
    });
    const after = states[1];
    const p1Cat = huntsFor("standard").find(
      (h) => h.hunter.player === 1 && h.hunter.type === "cat",
    )!;
    const path = huntPath(after.grid, after.pawns, p1Cat);
    expect(path).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [2, 1],
      [2, 2],
      [2, 3],
      [1, 3],
      [0, 3],
    ]);
    // Before the walls it is the top row, 3 steps.
    expect(huntPath(states[0].grid, states[0].pawns, p1Cat)).toHaveLength(4);
  });

  test("of the shortest walks, takes one around the other pawns", () => {
    // P1's cat [0,0] to P2's mouse [1,2]: 3 steps, by three walks. P2's
    // cat stands on [0,1], where the search's first walk went before
    // (right, right, down; checked against main e75f5a08, 2026-10-29).
    const setup: CustomSetupStandardInitialState = {
      pawns: {
        p1: { cat: [0, 0], mouse: [3, 3] },
        p2: { cat: [0, 1], mouse: [1, 2] },
      },
      walls: [],
      turn: { playerId: 2, actionsTaken: [] },
    };
    const { states } = replayDistances({
      variant: "standard",
      boardWidth: 4,
      boardHeight: 4,
      initialState: setup,
      moves: [],
    });
    const p1Cat = huntsFor("standard").find(
      (h) => h.hunter.player === 1 && h.hunter.type === "cat",
    )!;
    const path = huntPath(states[0].grid, states[0].pawns, p1Cat);
    expect(path).toHaveLength(4);
    // Not through P2's cat on [0,1]: down first.
    expect(path[1]).toEqual([1, 0]);
  });

  test("a walk through another pawn dots that pawn's cell in the video (C68, C98)", () => {
    // The top row is the only 3-step walk, and P2's cat stands on [0,1].
    const setup: CustomSetupStandardInitialState = {
      ...corridor,
      pawns: {
        p1: { cat: [0, 0], mouse: [3, 3] },
        p2: { cat: [0, 1], mouse: [0, 3] },
      },
    };
    const { states } = replayDistances({
      variant: "standard",
      boardWidth: 4,
      boardHeight: 4,
      initialState: setup,
      moves: [],
    });
    const p1Cat = huntsFor("standard").find(
      (h) => h.hunter.player === 1 && h.hunter.type === "cat",
    )!;
    const path = huntPath(states[0].grid, states[0].pawns, p1Cat);
    expect(path).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
    ]);
    // The first cell after the hunter holds P2's cat. The video draws a
    // dot on it, so the walk shows from the hunter, not from that cat
    // (Nil, 2026-11-15, C68). A cell is 0.25 of the 4x4 board.
    const cell = 0.25;
    const cellAt = ([r, c]: Cell) => ({
      x: (c + 0.5) * cell,
      y: (r + 0.5) * cell,
    });
    // C98 (Nil, 2026-12-12): a later vet note turned C68 back by passing
    // the pawn's cell as a hole; the video's dots draw over it anyway.
    const line = { ...videoWalk(path, cellAt), drawn: 1 };
    const dots = videoWalkDots({ ...line, holes: [cellAt([0, 1])] }, cell);
    const inCell = ([r, c]: Cell) =>
      dots.filter(
        (d) =>
          Math.abs(d.x - cellAt([r, c]).x) < cell / 2 &&
          Math.abs(d.y - cellAt([r, c]).y) < cell / 2,
      ).length;
    expect(inCell([0, 1])).toBeGreaterThan(0);
    expect(inCell([0, 2])).toBeGreaterThan(0);
    // The hunter and its target keep their cells clear.
    expect(inCell([0, 0])).toBe(0);
    expect(inCell([0, 3])).toBe(0);
  });

  test("the page paints the walk dots over the pawns and the narration's ring", () => {
    // stage.html: the board image holds the pawns, and the pawn effects sit
    // beside it; none of them sets a z-index, so the path layer, after
    // them in the board's camera, paints over them. The ring goes under too,
    // so a walk's number at the ringed pawn stays whole (5nhNuoZs, 2026-12-22).
    const html = readFileSync(join(import.meta.dir, "stage.html"), "utf8");
    const at = (id: string) => {
      const i = html.indexOf(`id="${id}"`);
      expect(i).toBeGreaterThan(-1);
      return i;
    };
    for (const under of [
      "boardImg",
      "boardPrev",
      "captureFx",
      "pawnFx",
      "pointer",
    ]) {
      expect(at(under)).toBeLessThan(at("pathSvg"));
    }
    const css = html.slice(0, html.indexOf("</style>"));
    for (const id of [
      "boardCam",
      "boardImg",
      "boardPrev",
      "captureFx",
      "pawnFx",
      "pointer",
      "pathSvg",
    ]) {
      const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) =>
        m[1].split(",").some((sel) => new RegExp(`#${id}\\b`).test(sel)),
      );
      for (const m of rules) expect(m[2]).not.toContain("z-index");
    }
  });

  test("has the length of the engine's walk in every position of a game", () => {
    const { states } = replayDistances({
      variant: "standard",
      boardWidth: 8,
      boardHeight: 8,
      initialState: buildStandardInitialState(8, 8) as never,
      moves: [">d5.>d4", "^e3.^f3", ">b7.^c6", "^g6.>e2", "^b3.>f6"],
    });
    const hunts = huntsFor("standard");
    for (const state of states) {
      const walks = huntWalks(state);
      hunts.forEach((hunt, i) => {
        const path = huntPath(state.grid, state.pawns, hunt);
        expect(path.length - 1).toBe(walks[i]);
        // Each step is to a neighbour the grid allows.
        for (let k = 1; k < path.length; k++) {
          expect(state.grid.accessibleNeighbors(path[k - 1])).toContainEqual(
            path[k],
          );
        }
      });
    }
  });
});

describe("preyTypeOf: the one pawn of a seat that the other side hunts", () => {
  test("standard and survival: the mouse", () => {
    expect(preyTypeOf("standard", 1)).toEqual({ type: "mouse" });
    expect(preyTypeOf("standard", 2)).toEqual({ type: "mouse" });
    expect(preyTypeOf("survival", 2)).toEqual({ type: "mouse" });
  });
  test("no prey or two prey types: a reason, never a guess", () => {
    // Classic: each cat runs to its own home; no seat's pawn is hunted.
    expect(preyTypeOf("classic", 1)).toEqual({
      reason: "in classic the other side hunts none of player 1's pawns",
    });
    // Survival: only player 1's cat hunts.
    expect("reason" in preyTypeOf("survival", 1)).toBe(true);
    // Animal Cycle: player 2's mouse and dog are both hunted.
    const cycle = preyTypeOf("animal-cycle", 2);
    expect("reason" in cycle && cycle.reason).toContain("2 of player 2's");
  });
});

describe("catchOf: the two pawns of the catch that ended a game", () => {
  const standard = (
    p1: { cat: Cell; mouse: Cell },
    p2: { cat: Cell; mouse: Cell },
  ) => ({ kind: "standard" as const, pawns: { 1: p1, 2: p2 } });
  // Player 1's cat stands on player 2's mouse.
  const caught = standard(
    { cat: [2, 2], mouse: [3, 3] },
    { cat: [0, 0], mouse: [2, 2] },
  );
  const cat = { player: 1, type: "cat" };
  const mouse = { player: 2, type: "mouse" };

  test("the winner's cat came onto the mouse, or the loser's mouse walked in", () => {
    expect(catchOf("standard", caught, { winner: 1, mover: 1 })).toEqual({
      hunter: cat,
      target: mouse,
      cell: [2, 2],
      moved: cat,
      waiting: mouse,
    } as never);
    expect(catchOf("standard", caught, { winner: 1, mover: 2 })).toMatchObject({
      cell: [2, 2],
      moved: mouse,
      waiting: cat,
    });
  });

  test("a turn of two pawns: the catch is the position's, whatever the turn names first", () => {
    // Player 2's cat goes a4 -> b4, and then their mouse walks into the cat.
    const { movers, states } = replayDistances({
      variant: "standard",
      boardWidth: 4,
      boardHeight: 4,
      initialState: {
        ...corridor,
        pawns: {
          p1: { cat: [2, 2], mouse: [3, 3] },
          p2: { cat: [0, 0], mouse: [2, 3] },
        },
      },
      moves: ["Cb4.Mc2"],
    });
    expect(
      catchOf("standard", states[1].pawns, { winner: 1, mover: movers[0] }),
    ).toMatchObject({ cell: [2, 2], moved: mouse, waiting: cat });
  });

  test("two cats on one cell, or a Classic cat at home, are no catch", () => {
    const cats = standard(
      { cat: [1, 1], mouse: [3, 3] },
      { cat: [1, 1], mouse: [0, 3] },
    );
    expect(catchOf("standard", cats, { winner: 1, mover: 1 })).toBeNull();
    const home = {
      kind: "classic" as const,
      pawns: {
        1: { cat: [0, 3] as Cell, home: [0, 3] as Cell },
        2: { cat: [0, 0] as Cell, home: [3, 3] as Cell },
      },
    };
    expect(catchOf("classic", home, { winner: 1, mover: 1 })).toBeNull();
  });
});

describe("savesAt: a move that sends the threatening cat away", () => {
  /** Player 1's cat goes from `near` to `far` steps with player 2's move. */
  const answered = (near: number | null, far: number | null) =>
    savesAt(
      {
        movers: [1, 2],
        distances: [
          { 1: 5, 2: 9 },
          { 1: near, 2: 9 },
          { 1: far, 2: 9 },
        ],
      },
      1,
    );

  test("from at most 2 steps to at least 3 more", () => {
    expect(answered(2, 5)).toBe(true);
    expect(answered(1, 7)).toBe(true);
    expect(answered(2, 4)).toBe(false);
    expect(answered(3, 9)).toBe(false);
  });

  test("not the first move, nor where a side hunts nothing", () => {
    const distances = [
      { 1: 2, 2: 9 },
      { 1: 9, 2: 9 },
    ];
    expect(savesAt({ movers: [1], distances }, 0)).toBe(false);
    expect(answered(null, null)).toBe(false);
  });

  test("not the same side's next move: its own cat walks away", () => {
    const distances = [
      { 1: 5, 2: 9 },
      { 1: 2, 2: 9 },
      { 1: 6, 2: 9 },
    ];
    expect(savesAt({ movers: [1, 1], distances }, 1)).toBe(false);
  });
});

describe("firstBlockedStep", () => {
  // v-2026-10-31-9 (game PnGQWON1), ply 7: the path's compared walk, the
  // cat's walk before >e2.>f3, was drawn after those walls landed and
  // crossed one (Nil, 2026-10-31: "the path you drew at 0:11 goes right
  // throw a wall").
  const PNG: CustomSetupStandardInitialState = {
    pawns: {
      p1: { cat: [1, 1], mouse: [4, 0] },
      p2: { cat: [1, 6], mouse: [4, 7] },
    },
    walls: [
      { cell: [0, 2], orientation: "vertical" },
      { cell: [0, 4], orientation: "vertical" },
      { cell: [3, 3], orientation: "horizontal" },
      { cell: [3, 4], orientation: "horizontal" },
      { cell: [4, 1], orientation: "horizontal" },
      { cell: [4, 6], orientation: "horizontal" },
      { cell: [6, 2], orientation: "horizontal" },
      { cell: [6, 5], orientation: "horizontal" },
      { cell: [7, 3], orientation: "horizontal" },
      { cell: [7, 4], orientation: "horizontal" },
    ],
    turn: { playerId: 1, actionsTaken: [] },
  };
  const { states } = replayDistances({
    variant: "standard",
    boardWidth: 8,
    boardHeight: 8,
    initialState: PNG,
    moves: [
      ">f7.^g6",
      ">f4.^h4",
      ">f6.^f7",
      "Ch6",
      ">e5.^f5",
      "Cg5",
      "Cb5",
      ">e2.>f3",
    ],
  });
  const [before, after] = [states[7], states[8]];

  test("the -9 case: the walk before the walls crosses one of them", () => {
    const blocked = huntsFor("standard").flatMap((hunt) => {
      const walk = huntPath(before.grid, before.pawns, hunt);
      const k = firstBlockedStep(after.grid, walk);
      return k < 0 ? [] : [{ hunter: hunt.hunter.player, k, walk }];
    });
    expect(blocked.length).toBeGreaterThan(0);
    for (const { k, walk } of blocked) {
      // Open on its own board, blocked on the board after the move.
      expect(firstBlockedStep(before.grid, walk)).toBe(-1);
      expect(firstBlockedStep(after.grid, walk.slice(0, k + 1))).toBe(-1);
      expect(firstBlockedStep(after.grid, walk.slice(k, k + 2))).toBe(0);
    }
  });

  test("a walk on its own board has no blocked step; a jump is not a step", () => {
    for (const state of states) {
      for (const hunt of huntsFor("standard")) {
        expect(
          firstBlockedStep(state.grid, huntPath(state.grid, state.pawns, hunt)),
        ).toBe(-1);
      }
    }
    expect(
      firstBlockedStep(states[0].grid, [
        [0, 0],
        [0, 2],
      ]),
    ).toBe(0);
    expect(firstBlockedStep(states[0].grid, [[0, 0]])).toBe(-1);
  });
});
