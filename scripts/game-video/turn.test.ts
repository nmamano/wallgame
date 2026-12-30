import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { CHROME } from "./chrome.mjs";
import {
  GLIDE_SECONDS,
  GROW_SECONDS,
  PIECE_GAP,
  alongWay,
  arrowSvg,
  catchGlide,
  catchLast,
  outsideFirst,
  cleanPlan,
  comesFrom,
  everyCell,
  glideSpot,
  grownWall,
  planTurn,
  progressAt,
  ringPoint,
  startBack,
  stepsAt,
  turnSeconds,
} from "./turn.mjs";
import {
  LABEL_CORNER,
  boardSteps,
  loadPictures,
  paintBoard,
  pawnStep,
  pawnsOnArrows,
} from "./turn-boards.mjs";

const close = (a: number[], b: number[]) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

describe("a turn lands piece by piece (C111)", () => {
  test("the steps first, then the walls, the last one on the move's landing", () => {
    const { pieces, start } = planTurn({
      steps: 1,
      walls: 1,
      landed: 10,
      room: 5,
    });
    expect(pieces.map((p) => p.kind)).toEqual(["step", "wall"]);
    close(
      pieces.map((p) => p.land),
      [10 - PIECE_GAP, 10],
    );
    close(
      pieces.map((p) => p.land - p.start),
      [GLIDE_SECONDS, GROW_SECONDS],
    );
    expect(start).toBeCloseTo(10 - PIECE_GAP - GLIDE_SECONDS, 9);
    expect(turnSeconds(1, 1)).toBeCloseTo(10 - start, 9);
  });

  test("one piece lands on the move's landing, and a move of nothing takes no time", () => {
    const one = planTurn({ steps: 0, walls: 1, landed: 4, room: 1 });
    expect(one.pieces.map((p) => p.land)).toEqual([4]);
    expect(planTurn({ steps: 0, walls: 0, landed: 4, room: 1 })).toEqual({
      start: 4,
      pieces: [],
    });
    expect(turnSeconds(0, 0)).toBe(0);
  });

  test("with little room (a fast-forward) all of it is shorter, still one by one", () => {
    const { pieces, start } = planTurn({
      steps: 0,
      walls: 2,
      landed: 1,
      room: 0.125,
    });
    expect(start).toBeCloseTo(0.875, 9);
    expect(pieces[0].land).toBeCloseTo(1 - PIECE_GAP / 2, 9);
    expect(pieces[1].land).toBe(1);
    // With none, the pieces appear with the move, as before.
    const none = planTurn({ steps: 1, walls: 1, landed: 1, room: 0 });
    expect(none.start).toBe(1);
    expect(none.pieces.map((p) => progressAt(p, 1))).toEqual([1, 1]);
  });

  test("a camera move can go between the two landings of a turn", () => {
    const turn = { steps: 2, walls: 0, landed: 5, gap: 1 };
    const whole = turnSeconds(2, 0, 1);
    expect(whole).toBeCloseTo(1 + GLIDE_SECONDS, 9);
    const { start, pieces } = planTurn({ ...turn, room: whole });
    expect(start).toBeCloseTo(5 - whole, 9);
    close(
      pieces.map((p) => p.land),
      [4, 5],
    );
    // The second step does not start before the camera is there.
    expect(pieces[1].start).toBeCloseTo(5 - GLIDE_SECONDS, 9);
    expect(progressAt(pieces[0], 4.5)).toBe(1);
    expect(progressAt(pieces[1], 4.5)).toBe(0);
  });

  test("a piece goes from 0 at its start to 1 at its landing", () => {
    const [step] = planTurn({ steps: 1, walls: 0, landed: 2, room: 1 }).pieces;
    expect(progressAt(step, step.start)).toBe(0);
    expect(progressAt(step, 2 - GLIDE_SECONDS / 2)).toBeCloseTo(0.5, 9);
    expect(progressAt(step, 2)).toBe(1);
  });

  test("the step that catches is the last one; the others keep their order", () => {
    interface Step {
      type: string;
      waiting?: { type: string };
    }
    const mouse: Step = { type: "mouse" };
    const cat: Step = { type: "cat", waiting: { type: "mouse" } };
    const free: Step = { type: "cat", waiting: undefined };
    expect(catchLast([cat, mouse])).toEqual([mouse, cat]);
    expect(catchLast([mouse, cat])).toEqual([mouse, cat]);
    expect(catchLast([free, mouse])).toEqual([free, mouse]);
  });

  test("the steps outside a lead zoom's frame go first; the others keep their order", () => {
    const inside = (s: string) => s.startsWith("in");
    expect(outsideFirst(["in-1", "out"], inside)).toEqual(["out", "in-1"]);
    expect(outsideFirst(["out", "in-1"], inside)).toEqual(["out", "in-1"]);
    expect(outsideFirst(["in-1", "in-2"], inside)).toEqual(["in-1", "in-2"]);
  });
});

describe("the glide and the arrow", () => {
  const way = [
    { x: 0, y: 0 },
    { x: 0.2, y: 0 },
    { x: 0.2, y: 0.2 },
  ];
  test("a step of two cells goes round its corner", () => {
    expect(alongWay(way, 0).at).toEqual({ x: 0, y: 0 });
    const half = alongWay(way, 0.5).at;
    close([half.x, half.y], [0.2, 0]);
    const late = alongWay(way, 0.75);
    close([late.at.x, late.at.y], [0.2, 0.1]);
    expect(late.way).toHaveLength(3);
    expect(alongWay(way, 1).way).toEqual(way);
  });

  test("a straight step of two cells crosses the one between them", () => {
    expect(
      everyCell([
        [2, 7],
        [2, 5],
      ]),
    ).toEqual([
      [2, 7],
      [2, 6],
      [2, 5],
    ]);
    expect(
      everyCell([
        [2, 1],
        [2, 0],
        [3, 0],
      ]),
    ).toEqual([
      [2, 1],
      [2, 0],
      [3, 0],
    ]);
  });

  test("the narration's ring glides with the pawn it names, and rests on its cell", () => {
    const steps = [{ player: 1, type: "cat", points: [way[0], way[1]] }];
    const { pieces } = planTurn({ steps: 1, walls: 1, landed: 10, room: 5 });
    const old = way[0];
    const ring = (t: number, type = "cat") =>
      ringPoint(
        stepsAt(steps, pieces, t).map((m) => ({ ...m.step, at: m.at })),
        { player: 1, type },
        old,
      );
    const { start, land } = pieces[0];
    expect(ring(start - 0.1)).toEqual(old);
    const mid = ring((start + land) / 2);
    close(
      [mid.x, mid.y],
      [(way[0].x + way[1].x) / 2, (way[0].y + way[1].y) / 2],
    );
    // The step has landed, the wall has not: the board is still the old one.
    expect(ring(land)).toEqual(way[1]);
    expect(ring(land, "mouse")).toEqual(old);
    expect(ringPoint(undefined, { player: 1, type: "cat" }, old)).toEqual(old);
  });

  test("the arrow has its head only when the pawn has landed, and stops before it", () => {
    const arrow = { points: way, color: "rgb(1,2,3)", pitch: 0.2 };
    expect(arrowSvg(arrow)).toContain(" Z");
    expect(arrowSvg({ ...arrow, head: false })).not.toContain(" Z");
    // The tip: 0.3 of a cell before the new cell's middle, at 1000 a picture.
    expect(arrowSvg(arrow)).toContain("200.0 140.0");
    expect(arrowSvg({ ...arrow, points: [way[0], way[0]] })).toBe("");
  });

  test("a pawn glides from its place and size to the ones it lands with", () => {
    const [start, goal] = [way[0], way[1]];
    const from = { x: 0.01, y: 0, w: 0.1, h: 0.1 };
    const to = { x: 0.17, y: 0.02, w: 0.05, h: 0.05 };
    const spot = (k: number) =>
      Object.values(
        glideSpot({
          from,
          to,
          start,
          goal,
          at: alongWay([start, goal], k).at,
          k,
        }),
      );
    close(spot(0), Object.values(from));
    close(spot(1), Object.values(to));
    close(spot(0.5), [0.09, 0.01, 0.075, 0.075]);
  });

  test("a catch glides into the capture picture: no pawn gets small, and nothing jumps (C96, C111)", () => {
    const [start, goal] = [way[0], way[1]];
    const size = { w: 0.12, h: 0.12 };
    const picture = {
      cell: "kept",
      cat: { x: 0.17, y: -0.08, w: 0.13, h: 0.13 },
      mouse: { x: 0.12, y: -0.02, w: 0.1, h: 0.1 },
    };
    for (const mover of ["cat", "mouse"] as const) {
      const other = mover === "cat" ? "mouse" : "cat";
      const at = (k: number) =>
        catchGlide({
          picture,
          mover,
          step: {
            from: { ...start, ...size },
            start,
            goal,
            at: alongWay([start, goal], k).at,
            k,
          },
          waiting: { ...goal, ...size },
        });
      // It starts as the board shows both pawns, by their corners.
      close(Object.values(at(0)[mover]), [-0.06, -0.06, 0.12, 0.12]);
      close(Object.values(at(0)[other]), [0.14, -0.06, 0.12, 0.12]);
      // It ends as the picture that stays.
      for (const pawn of ["cat", "mouse"] as const) {
        close(Object.values(at(1)[pawn]), Object.values(picture[pawn]));
        for (const k of [0.2, 0.5, 0.8]) {
          expect(at(k)[pawn].w).toBeGreaterThanOrEqual(0.1);
        }
      }
      expect(at(0.5).cell).toBe("kept");
    }
  });

  test("the arrow of a catch stops before the cell that the two pawns fill", () => {
    const arrow = { points: [way[0], way[1]], color: "#111", pitch: 0.2 };
    // Its tip and white line end at the cell's edge: 0.2 - 0.16 / 2 = 0.12.
    const tip = 1000 * (0.12 - 0.2 * (0.07 + 0.02));
    expect(arrowSvg({ ...arrow, cell: 0.16 })).toContain(
      `${tip.toFixed(1)} 0.0`,
    );
  });

  test("where the catch's picture stands in its way, it ends sooner and starts further back", () => {
    const arrow = { points: [way[0], way[1]], color: "#111", pitch: 0.2 };
    const tip = 1000 * (0.12 - 0.2 * (0.07 + 0.02 + 0.2));
    expect(arrowSvg({ ...arrow, cell: 0.16, trim: 0.2 })).toContain(
      `${tip.toFixed(1)} 0.0`,
    );
    const [a, b] = startBack([way[0], way[1]], 0.04);
    close([a.x, a.y, b.x, b.y], [-0.04, 0, way[1].x, way[1].y]);
    expect(startBack([way[0], way[0]], 0.04)).toEqual([way[0], way[0]]);
  });

  test("the side a step comes from is its last leg's", () => {
    const [left, middle] = [
      { x: 0, y: 0.5 },
      { x: 0.2, y: 0.5 },
    ];
    expect(comesFrom([left, middle])).toBe("left");
    expect(comesFrom([middle, left])).toBe("right");
    expect(comesFrom([left, middle, { x: 0.2, y: 0.7 }])).toBe("above");
    expect(comesFrom([left, middle, { x: 0.2, y: 0.3 }])).toBe("below");
    expect(comesFrom([{ x: 0, y: 0.3 }, left, middle])).toBe("left");
  });

  test("a wall grows from its middle to its whole line", () => {
    close(grownWall([0, 0.5, 0.2, 0.5], 0.5), [0.05, 0.5, 0.15, 0.5]);
    close(grownWall([0, 0.5, 0.2, 0.5], 1), [0, 0.5, 0.2, 0.5]);
  });
});

describe("the clean board pictures", () => {
  // A cat goes a1 -> b1 -> c1 on a row; a mouse never leaves d1.
  const cell = (c: number) => [0, c];
  const boards = [0, 1, 2].map((c) => ({ cells: [cell(c), cell(3)] }));
  const routes = [[], [[cell(0), cell(1)]], [[cell(1), cell(2)]]];
  const clean = cleanPlan(boards, routes);

  test("a cell comes from the first board where it is empty and has no arrow", () => {
    expect(clean.from(cell(0))).toBe(2);
    expect(clean.from(cell(1))).toBe(0);
    expect(clean.from(cell(3))).toBeNull();
  });

  test("a pawn that leaves for the first time on the last move: its cell's corners come from the last board, not from a picture of the pawn", () => {
    // A cat waits on a1, and goes to b1 with the only move.
    const late = cleanPlan(
      [{ cells: [cell(0)] }, { cells: [cell(1)] }],
      [[], [[cell(0), cell(1)]]],
    );
    expect(late.from(cell(0))).toBeNull();
    expect(late.corners(cell(0))).toBe(1);
    // A pawn that never leaves: from a board where another joins it, if any.
    expect(clean.corners(cell(3))).toBeNull();
    const joined = cleanPlan(
      [{ cells: [cell(0), cell(1)] }, { cells: [cell(1), cell(1)] }],
      [[], [[cell(0), cell(1)]]],
    );
    expect(joined.corners(cell(1))).toBe(1);
    const [step] = boardSteps({
      clean: late,
      cells: [cell(0)],
      gaps: [],
      walled: () => false,
      arrows: [],
      pawns: [],
      at: ([r, c]: number[]) => ({ x: c + 0.5, y: r + 0.5 }),
      cell: { x: 0.8, y: 0.8 },
      pitch: { x: 1, y: 1 },
      label: { x: 0.02, y: 0.03 },
      faces: [],
      // The pawn on this cell of the board whose corner is copied, only.
      stood: (board: number) => [
        { cell: cell(0), src: `mouse${board}`, x: 0.5, y: 0.5, w: 0.6, h: 0.6 },
        { cell: cell(2), src: "cat", x: 2.5, y: 0.5, w: 0.6, h: 0.6 },
      ],
    });
    expect(step).toMatchObject({
      do: "cell",
      from: null,
      corners: 1,
      label: [0.02, 0.03],
      stood: [{ src: "mouse1", box: [0.2, 0.2, 0.6, 0.6] }],
    });
  });

  test("a beat shakes a pawn alone where an arrow ends: not a pawn off the arrow's way, nor one of a pair", () => {
    const pawn = (n: number, src: string) => ({
      ...{ cell: cell(n), src, x: n + 0.5, y: 0.5 },
      ...{ w: 0.6, h: 0.6 },
    });
    const [mouse, cat, far] = [pawn(1, "mouse"), pawn(2, "cat"), pawn(5, "x")];
    const cells = [cell(0), cell(1), cell(2)];
    expect(pawnsOnArrows(cells, [mouse, cat, far])).toEqual([mouse, cat]);
    expect(pawnsOnArrows(cells, [mouse, cat, pawn(2, "mouse2")])).toEqual([
      mouse,
    ]);
    // Alone, it is drawn as on its board.
    const steps = boardSteps({
      ...{ clean, cells, gaps: [], arrows: [], faces: [], pawns: [mouse] },
      walled: () => false,
      at: ([r, c]: number[]) => ({ x: c + 0.5, y: r + 0.5 }),
      ...{ cell: { x: 0.8, y: 0.8 }, pitch: { x: 1, y: 1 } },
      ...{ label: { x: 0.02, y: 0.03 }, stood: () => [] },
    });
    expect(steps.at(-1)).toEqual(pawnStep(mouse));
  });

  test("the corner kept for a cell's label holds the tallest letter, and no small pawn", () => {
    // Measured on the page (LABEL_CORNER): "f" is 12 px high with its margin,
    // "g" 9 px wide, and a pair's pawns start 14.5 px from the edge.
    expect(LABEL_CORNER.x).toBeGreaterThan(9);
    expect(LABEL_CORNER.y).toBeGreaterThan(12);
    expect(LABEL_CORNER.y).toBeLessThan(14.5);
  });

  test("a board's steps: its cells, its gaps from the start board, the arrow, then the pawns", () => {
    expect(clean.cells(1)).toEqual([cell(0), cell(1)]);
    const steps = boardSteps({
      clean,
      cells: clean.cells(1),
      gaps: clean.gaps(1),
      walled: () => false,
      arrows: ["<path/>"],
      pawns: [
        { cell: cell(1), src: "cat", x: 1.5, y: 0.5, w: 0.6, h: 0.6 },
        { cell: cell(3), src: "mouse", x: 3.5, y: 0.5, w: 0.6, h: 0.6 },
      ],
      at: ([r, c]: number[]) => ({ x: c + 0.5, y: r + 0.5 }),
      cell: { x: 0.8, y: 0.8 },
      pitch: { x: 1, y: 1 },
      label: { x: 0.02, y: 0.03 },
      faces: [],
      stood: () => [],
    });
    // The mouse stands on no cell that is painted, so it stays the page's.
    expect(steps.map((s) => s.do)).toEqual([
      "cell",
      "cell",
      "gap",
      "svg",
      "pawn",
    ]);
    expect(steps[2]).toMatchObject({ from: 0 });
    close((steps[2] as { box: number[] }).box, [0.9, 0.25, 0.2, 0.5]);
  });

  test("another face: the old drawing goes on its own board, under the arrow; on a cleaned cell only the new one is drawn", () => {
    const at = (c: number, src: string, was: string) => ({
      ...{ cell: cell(c), src, was, x: c + 0.5, y: 0.5, w: 0.6, h: 0.6 },
    });
    const faces = [
      at(1, "p1-mouse-scared", "p1-mouse"),
      at(3, "p2-mouse-scared", "p2-mouse"),
    ];
    const steps = boardSteps({
      clean,
      cells: clean.cells(1),
      gaps: [],
      walled: () => false,
      arrows: ["<path/>"],
      pawns: faces,
      at: ([r, c]: number[]) => ({ x: c + 0.5, y: r + 0.5 }),
      cell: { x: 0.8, y: 0.8 },
      pitch: { x: 1, y: 1 },
      label: { x: 0.02, y: 0.03 },
      faces,
      stood: () => [],
    });
    expect(steps.map((s) => s.do)).toEqual([
      "cell",
      "cell",
      "face",
      "svg",
      "pawn",
    ]);
    expect(steps[2]).toMatchObject({
      was: "p2-mouse",
      src: "p2-mouse-scared",
    });
    expect(steps[4]).toMatchObject({ src: "p1-mouse-scared" });
  });
});

/**
 * A step and, in the same turn, a wall across it (vet of v-2026-12-27-4,
 * 2026-12-29): the strip under the page's arrow came from the start board, so
 * the new wall had a hole once the arrow was gone.
 */
describe("the gap that a step crossed", () => {
  // Cells of 40 px, 60 px from middle to middle, on a board of 120 px.
  const steps = (to: number[], walled: boolean) =>
    boardSteps({
      clean: cleanPlan([{ cells: [] }], [[]]),
      cells: [],
      gaps: [[[0, 0], to]],
      walled: () => walled,
      arrows: [],
      pawns: [],
      at: ([r, c]: number[]) => ({ x: (c + 0.5) / 2, y: (r + 0.5) / 2 }),
      cell: { x: 40 / 120, y: 40 / 120 },
      pitch: { x: 0.5, y: 0.5 },
      label: { x: 0.02, y: 0.03 },
      faces: [],
      stood: () => [],
    });
  const ways: [string, number[]][] = [
    ["to the side", [0, 1]],
    ["down", [1, 0]],
  ];

  test("walled in the same turn, it is drawn along its wall", () => {
    expect(steps([0, 1], true)).toMatchObject([{ do: "wall", down: true }]);
    expect(steps([1, 0], true)).toMatchObject([{ do: "wall", down: false }]);
    expect(steps([1, 0], false)).toMatchObject([{ do: "gap", from: 0 }]);
  });

  test.skipIf(!existsSync(CHROME))(
    "in Chromium: the wall is whole, and an open gap is empty, with no arrow",
    async () => {
      // The gap to the right of the first cell; turned, the one under it. The
      // wall's edge has a line of its own, the arrow lies over its middle.
      const board = (to: number[], wall: boolean, arrow: boolean) =>
        `data:image/svg+xml,${encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" shape-rendering="crispEdges"><rect width="120" height="120" fill="#0a1128"/><g${to[0] === 1 ? ' transform="matrix(0 1 1 0 0 0)"' : ""}>${
            wall
              ? '<rect x="50" y="5" width="20" height="50" fill="#2563eb"/><rect x="50" y="5" width="2" height="50" fill="#60a5fa"/>'
              : ""
          }${arrow ? '<rect x="50" y="18" width="20" height="24" fill="#fff"/>' : ""}</g></svg>`,
        )}`;
      const browser = await chromium.launch({ executablePath: CHROME });
      try {
        const page = await browser.newPage();
        for (const [name, to] of ways) {
          for (const wall of [true, false]) {
            await page.evaluate(loadPictures, {
              board0: board(to, false, false),
              board1: board(to, wall, true),
              board2: board(to, wall, false),
            });
            const paint = async (n: number, s: ReturnType<typeof steps>) => {
              const paints = paintBoard as (
                board: object,
              ) => Promise<{ png: string }>;
              const { png } = await page.evaluate(paints, {
                board: n,
                steps: s,
              });
              return png;
            };
            const painted = await paint(1, steps(to, wall));
            const asked = [name, wall ? "walled" : "open"];
            expect([...asked, painted === (await paint(2, []))]).toEqual([
              ...asked,
              true,
            ]);
            // The arrow was there to clean.
            expect(painted === (await paint(1, []))).toBe(false);
          }
        }
      } finally {
        await browser.close();
      }
    },
    20_000,
  );
});
