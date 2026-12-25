import { describe, expect, test } from "bun:test";
import {
  HAND_IN,
  HAND_OUT,
  HAND_PAWN_SLIVER,
  OUTER,
  covers,
  handAt,
  handRoom,
  outlineOf,
  planHand,
  viewOf,
  wallTerms,
} from "./hand.mjs";
import { PIECE_GAP } from "./turn.mjs";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A square board of `n` cells: its pitch, walls and pawns, in 0..1. */
const board = (n: number) => {
  const col = (cell: string) => cell.charCodeAt(0) - "a".charCodeAt(0);
  const row = (cell: string) => n - Number(cell.slice(1));
  return {
    pitch: { x: 1 / n, y: 1 / n },
    wall: (term: string) => {
      const cell = term.slice(1);
      const [c, r] = [col(cell), row(cell)];
      return (
        term.startsWith("^") ? [c, r, c + 1, r] : [c + 1, r, c + 1, r + 1]
      ).map((v) => v / n);
    },
    pawn: (cell: string): Box => ({
      x: (col(cell) + 0.5) / n,
      y: (row(cell) + 0.5) / n,
      w: 0.6 / n,
      h: 0.6 / n,
    }),
  };
};

const plan = (
  size: number,
  walls: string[],
  pawns: string[],
  more: {
    named?: string[];
    view?: number[];
    lead?: number;
    ordered?: boolean;
  } = {},
) => {
  const b = board(size);
  return planHand({
    lines: walls.map(b.wall),
    landed: 10,
    lead: more.lead ?? HAND_IN[walls.length as 1 | 2],
    out: HAND_OUT,
    before: pawns.map(b.pawn),
    after: pawns.map(b.pawn),
    named: (more.named ?? []).map(b.pawn),
    pitch: b.pitch,
    view: more.view,
    ordered: more.ordered,
  });
};

/** What the hand shows on each frame, from its start to its end. */
const frames = (h: ReturnType<typeof planHand>) => {
  const out = [];
  const first = Math.ceil(h.start * 30 - 1e-6);
  for (let n = first; n / 30 < h.end - 1e-6; n += 1) {
    const at = handAt(h, n / 30);
    if (!at) throw new Error(`no hand at ${n / 30}`);
    out.push({ t: n / 30, ...at });
  }
  return out;
};

const closeTo = (a: number[], b: number[]) => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));
};

describe("a hand sets the walls (C110)", () => {
  test("the wall terms of a move, without its pawns", () => {
    expect(wallTerms("Cc1.>e6")).toEqual([">e6"]);
    expect(wallTerms(">f4.^h3")).toEqual([">f4", "^h3"]);
    expect(wallTerms("Ca2.Cb2")).toEqual([]);
    expect(wallTerms(undefined)).toEqual([]);
  });

  test("the last wall is in its slot at the landing, and from then on the board shows it", () => {
    for (const size of [6, 8]) {
      const h = plan(size, [">c3", "^d4"], ["a1", "f6"]);
      const shown = frames(h);
      const before = shown.filter((f) => f.t < 10 - 1e-6);
      closeTo(before.at(-1)?.held ?? [], board(size).wall("^d4"));
      for (const f of shown.filter((f) => f.t >= 10 - 1e-6)) {
        expect(f.held).toBeNull();
        expect(f.set).toEqual([]);
      }
    }
  });

  test("of two walls, the first is down before the second comes, and stays", () => {
    const h = plan(8, [">c3", "^d4"], ["a1", "h8"]);
    const [first] = h.setAt;
    // A turn's two landings are PIECE_GAP apart (turn.mjs, C111).
    expect(first).toBeCloseTo(10 - PIECE_GAP, 9);
    const shown = frames(h).filter((f) => f.t < 10 - 1e-6);
    for (const f of shown) {
      expect(f.set).toHaveLength(f.t < first - 1e-6 ? 0 : 1);
    }
    // It lets go between them: the open hand holds nothing.
    expect(shown.some((f) => f.set.length === 1 && f.held === null)).toBe(true);
  });

  test("it comes in from outside the view and leaves it again", () => {
    const h = plan(8, [">c3"], ["a1", "h8"]);
    const out = (p: { x: number; y: number }) =>
      p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1;
    expect(out(frames(h)[0])).toBe(true);
    expect(handAt(h, 10 + HAND_OUT)).toBeNull();
    expect(handAt(h, h.start - 0.01)).toBeNull();
    // Inside a zoom, the edge is the zoom's own.
    const view = viewOf({ x: 0.3, y: 0.7, scale: 2 });
    closeTo(view, [0.15, 0.35, 0.65, 0.85]);
    const at = frames(plan(8, [">c3"], [], { view }))[0];
    expect(
      at.x < view[0] || at.y < view[1] || at.x > view[2] || at.y > view[3],
    ).toBe(true);
    expect(viewOf(null)).toEqual([0, 0, 1, 1]);
  });

  test("it covers no pawn as a wall goes down, when a side is free", () => {
    // lab-2026-12-20-32 ply 4: the cat and the mouse share g4, beside >f4;
    // the hand comes from below.
    const h = plan(8, ["^h3", ">f4"], ["b4", "d8", "g4"]);
    expect(h.pawnShare).toBeLessThanOrEqual(HAND_PAWN_SLIVER);
    expect(h.side).toBe("bottom");
    // On a 6x6 board the cells, and so the hand, are bigger.
    const small = plan(6, [">c3"], ["c3", "d3", "a6"]);
    expect(small.pawnShare).toBeLessThanOrEqual(HAND_PAWN_SLIVER);
  });

  test("on its way it goes round the pawn that the narrator names", () => {
    // The short way to ^d3 is from below, over the pawn on d1.
    expect(plan(8, ["^d3"], []).side).toBe("bottom");
    const h = plan(8, ["^d3"], ["d1"], { named: ["d1"] });
    expect(h.namedShare).toBeLessThanOrEqual(HAND_PAWN_SLIVER);
    expect(h.side).not.toBe("bottom");
  });

  test("it crosses no pawn on its way in, between two walls and out", () => {
    // lab-2026-12-24-44, the vet of v-2026-12-24-1: ply 5 crossed bro's cat
    // and mouse, ply 22 the bot's cat and bro's mouse.
    for (const [walls, pawns] of [
      [
        ["^g4", "^h4"],
        ["c5", "a5", "h6", "h4"],
      ],
      [
        ["^c6", "^h5"],
        ["d3", "a5", "c7", "h4"],
      ],
    ]) {
      const h = plan(8, walls, pawns);
      expect(h.wayShare).toBeLessThanOrEqual(HAND_PAWN_SLIVER);
      expect(h.pawnShare).toBeLessThanOrEqual(HAND_PAWN_SLIVER);
    }
    // Ply 5: a straight way out grazed the cat on h6; a bowed one is free.
    const five = plan(8, ["^g4", "^h4"], ["c5", "a5", "h6", "h4"]);
    expect(five.wayShare).toBe(0);
    // With nothing in the way it stays with its arm, straight.
    const free = plan(8, [">c3", "^d4"], []);
    expect([free.enter, free.leave, ...free.bows]).toEqual([
      free.side,
      free.side,
      0,
      0,
      0,
    ]);
    // A move whose walls have an order (a glow comes on the last) keeps it.
    expect(
      plan(8, ["^g4", "^h4"], ["c5", "a5", "h6"], { ordered: true }).swapped,
    ).toBe(false);
  });

  test("what covers a pawn is the drawn hand, open fingers too", () => {
    for (const open of [0, 0.5, 1]) {
      for (const { from, to, reach } of outlineOf(open)) {
        for (const [u, v] of [from, to]) {
          expect(u - reach).toBeGreaterThan(OUTER.u[0]);
          expect(u + reach).toBeLessThan(OUTER.u[1]);
          expect(v - reach).toBeGreaterThan(OUTER.v[0]);
          expect(v + reach).toBeLessThan(OUTER.v[1]);
        }
      }
    }
    // The open fingertips reach past the held ones (the Director's find on
    // ply 5 of lab-2026-12-24-44: they covered the cat's tail).
    const tip = (open: number) =>
      Math.min(...outlineOf(open).map(({ to: [, v], reach }) => v - reach));
    expect(tip(1)).toBeLessThan(tip(0) - 0.1);
  });

  test("a hand that the board's edge would hide takes another side", () => {
    // lab-2026-12-25-10 ply 32: the wall ^a1 between the cat on a2 and the
    // mouse on a1. From the left only a fingertip showed.
    const h = plan(6, ["^a1"], ["a2", "a1", "d2", "f1"]);
    expect(h.side).toBe("right");
    expect(h.pawnShare).toBeLessThanOrEqual(HAND_PAWN_SLIVER);
    expect(h.wayShare).toBeLessThan(0.2);
  });

  test("on no frame does it cover more of a pawn than the plan says", () => {
    // With two walls its start and the first set lie between two frames. On
    // these boards a plan made between the frames called a way free that
    // covers 0.22 to 0.56 of a pawn (VR1 236 F1).
    for (const [size, walls, pawns] of [
      [6, ["^b5", "^f3"], ["d3", "d6", "c6", "a4"]],
      [6, [">d2", ">a6"], ["e5", "f1", "b4", "d5"]],
      [8, [">a7", ">f1"], ["g4", "b2", "e5", "g7"]],
      [8, [">f1", "^g7"], ["e1", "g5", "c1", "d5"]],
    ] as const) {
      const b = board(size);
      const h = plan(size, [...walls], [...pawns]);
      const most = Math.max(
        ...frames(h).flatMap((at) =>
          pawns.map((p) => covers({ ...at, pitch: b.pitch }, b.pawn(p))),
        ),
      );
      expect(most).toBeLessThanOrEqual(h.wayShare + 1e-9);
      expect(h.wayShare).toBeLessThanOrEqual(HAND_PAWN_SLIVER);
    }
  });

  test("the shortest hand still sets both walls, in order", () => {
    const h = plan(8, [">c3", ">c2"], [], { lead: 0.2 });
    const shown = frames(h);
    const last = shown.filter((f) => f.t < 10 - 1e-6).at(-1);
    closeTo(last?.held ?? [], board(8).wall(">c2"));
    for (const f of shown) {
      for (const v of [f.x, f.y, f.lift, f.open]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });
});

describe("the hand's room before a landing", () => {
  const from = (pictures: { start: number; end: number | null }[]) =>
    handRoom({ landed: 10, free: 9, pictures });
  test("a picture that ends by about the landing goes first", () => {
    // The stare on ply 35 of lab-2026-12-20-32 faded over the landing.
    expect(from([{ start: 8, end: 9.5 }])).toBe(9.5);
    expect(from([{ start: 8, end: 10.15 }])).toBe(10.15);
    expect(from([{ start: 5, end: 7 }])).toBe(9);
  });
  test("one that stays up through the move, or opens at it, does not count", () => {
    expect(from([{ start: 8, end: 12 }])).toBe(9);
    expect(from([{ start: 8, end: null }])).toBe(9);
    expect(from([{ start: 10, end: 10.4 }])).toBe(9);
  });
});
