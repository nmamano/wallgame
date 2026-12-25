/**
 * The hand that sets the walls (edl.mjs `wallHand`; CASES C110, Nil,
 * 2026-12-24, feedback from a viewer: "You can't watch a bunch of red and
 * blue lines appear and suddenly understand how the game works. Maybe try
 * animated a hand placing the walls"). A cartoon hand in the seat's colour
 * brings each wall, sets it into its slot, lets go and leaves; a move's
 * two walls go down one after the other. Our own drawing (stage.html
 * paintHands).
 *
 * The last wall lands on the move's own landing, so no click and no counter
 * moves: the hand comes in while the position before the move still rests,
 * and is gone HAND_OUT after the landing, before the ply's first effect.
 *
 * Pure: no page, no files. Points are fractions of the board image, times
 * are seconds of the video.
 */

/**
 * A point; a pawn's box round its centre; a wall as [x1, y1, x2, y2].
 * @typedef {{ x: number, y: number }} Point
 * @typedef {{ x: number, y: number, w: number, h: number }} PawnBox
 * @typedef {number[]} WallLine
 * @typedef {"bottom" | "left" | "top" | "right"} Side
 * One move's hand (planHand): its walls and grips in the order they go
 * down, the edge its arm points to, the edges it comes from and leaves to,
 * the bow of its way between two walls in cells, its turn in degrees, when
 * it starts, sets
 * each wall and is gone, and the largest share of a pawn it covers as a
 * wall goes down, of a named pawn on its way, and of any pawn on its way.
 * @typedef {{
 *   lines: WallLine[], grips: Point[],
 *   side: Side, enter: Side, leave: Side, bow: number,
 *   mirror: number, turn: number, pitch: Point, view: number[],
 *   start: number, setAt: number[], end: number,
 *   pawnShare: number, namedShare: number, wayShare: number, score: number,
 * }} Hand
 */

/** Seconds a hand takes before the landing, for one wall and for two. */
export const HAND_IN = { 1: 0.4, 2: 0.62 };
/** The least that still reads; a ply with less room is a WARN. */
export const HAND_IN_LEAST = { 1: 0.3, 2: 0.4 };
/** Seconds the hand takes to let go and leave, after the landing. */
export const HAND_OUT = 0.3;
/**
 * The walls as the site paints them (frontend/src/lib/player-colors.ts
 * colorHexMap; the same on a capture's pixels, 2026-12-24). A seat's accent
 * is brighter: with it, a wall changed colour as it landed.
 */
export const SITE_WALL_RGB = {
  red: "rgb(220,38,38)",
  blue: "rgb(37,99,235)",
};

/** A share of a pawn's box this small is its empty edge, not the pawn. */
export const HAND_PAWN_SLIVER = 0.06;

const FRAME = 1 / 30;
/** Seconds an open hand rests on a wall it has just set. */
const LET_GO = 2 * FRAME;
/** When the first of two walls is down: this share of the way in is left. */
const SECOND_WALL = 0.42;
/** The hand's box round its fingertips, in cells; the arm goes to +y. */
const BOX = { x0: -0.3, x1: 0.85, y0: 0.05, y1: 1.4 };
/** How far it leans, in degrees: a little, or more to get off a pawn. */
const TILTS = [10, 40];
/** How far its way between two walls may bow, in cells, to miss a pawn. */
const BOWS = [0, 1, -1];
/** The whole board: what the camera shows with no zoom. */
const WHOLE = [0, 0, 1, 1];

/** Where the arm goes: the edge the hand comes from, and its turn. */
const SIDES = {
  bottom: { dx: 0, dy: 1, turn: 0 },
  left: { dx: -1, dy: 0, turn: 90 },
  top: { dx: 0, dy: -1, turn: 180 },
  right: { dx: 1, dy: 0, turn: -90 },
};

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeOut = (x) => 1 - (1 - x) ** 3;
const easeInOut = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
const mix = (a, b, k) => a + (b - a) * k;

/**
 * The wall terms of a move's notation, in its order.
 * @param {string | null | undefined} notation
 * @returns {string[]}
 */
export const wallTerms = (notation) =>
  String(notation ?? "")
    .split(".")
    .filter((t) => t.startsWith(">") || t.startsWith("^"));

/**
 * The part of the board a zoom shows ({ x, y, scale }, x and y its
 * transform origin), as [x0, y0, x1, y1]; the whole board for none.
 * @param {{ x: number, y: number, scale: number } | null | undefined} zoom
 * @returns {number[]}
 */
export const viewOf = (zoom) =>
  zoom
    ? [
        zoom.x - zoom.x / zoom.scale,
        zoom.y - zoom.y / zoom.scale,
        zoom.x + (1 - zoom.x) / zoom.scale,
        zoom.y + (1 - zoom.y) / zoom.scale,
      ]
    : WHOLE;

/** Where the fingers hold the wall `line` for an arm that goes to `side`. */
const gripOf = ([x1, y1, x2, y2], side) => {
  const { dx, dy } = SIDES[side];
  const along = x1 === x2 ? dy : dx;
  // Across the arm: the wall's middle. Along it: its end near the arm.
  const k = along === 0 ? 0.5 : along > 0 ? 0.86 : 0.14;
  return { x: mix(x1, x2, k), y: mix(y1, y2, k) };
};

/**
 * The edges a hand with its arm to `side` may come from and leave to: along
 * its arm first, or sideways; never fingers first.
 * @param {Side} side
 * @returns {Side[]}
 */
const edgesFor = (side) => [
  side,
  .../** @type {Side[]} */ (
    SIDES[side].dx === 0 ? ["left", "right"] : ["top", "bottom"]
  ),
];

/** The way from a grip to the edge of the view on `side`, in cells. */
const wayOut = (grip, side, pitch, [x0, y0, x1, y1]) =>
  ({
    bottom: (y1 - grip.y) / pitch.y,
    top: (grip.y - y0) / pitch.y,
    left: (grip.x - x0) / pitch.x,
    right: (x1 - grip.x) / pitch.x,
  })[side];

/**
 * The share of a pawn's box ({ x, y: its centre, w, h }) under a hand whose
 * fingertips are at `x`, `y`, or under the wall `held` in it.
 */
const covers = ({ turn, mirror, held, pitch, ...at }, pawn) => {
  const a = (-turn * Math.PI) / 180;
  const n = 6;
  let hit = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const x = pawn.x + ((i + 0.5) / n - 0.5) * pawn.w;
      const y = pawn.y + ((j + 0.5) / n - 0.5) * pawn.h;
      const px = (x - at.x) / pitch.x;
      const py = (y - at.y) / pitch.y;
      const u = (px * Math.cos(a) - py * Math.sin(a)) * mirror;
      const v = px * Math.sin(a) + py * Math.cos(a);
      const inHand = u > BOX.x0 && u < BOX.x1 && v > BOX.y0 && v < BOX.y1;
      const inWall =
        held &&
        x > held[0] - pitch.x * 0.1 &&
        x < held[2] + pitch.x * 0.1 &&
        y > held[1] - pitch.y * 0.1 &&
        y < held[3] + pitch.y * 0.1;
      if (inHand || inWall) hit += 1;
    }
  }
  return hit / (n * n);
};

/**
 * One move's hand. `lines`: its walls ([x1, y1, x2, y2]), in the order they
 * go down; `landed`: the move's landing; `lead`: the seconds it has before
 * it, `out` after it; `before`, `after`: the boxes of the pawns before and
 * after the move; `named`: those of the pawns a narration line rings meanwhile;
 * `view`: the part of the board the camera shows.
 *
 * Its arm points to the edge where, in this order of weight: it covers no
 * pawn as a wall goes down, it does not cross a named pawn on its way, the
 * view does not cut it off, it crosses no other pawn, it leans little, and
 * its way is short. For each arm, each part of its way (in, between two
 * walls, out) is the one that is best by the same order (Wall Game
 * Director, 2026-12-25, the vet of v-2026-12-24-1: it crossed 2 pawns).
 * @param {{
 *   lines: WallLine[], landed: number, lead: number, out: number,
 *   before: PawnBox[], after: PawnBox[], named?: PawnBox[],
 *   pitch: Point, view?: number[],
 * }} move
 * @returns {Hand}
 */
export function planHand({
  lines,
  landed,
  lead,
  out,
  before,
  after,
  named = [],
  pitch,
  view = WHOLE,
}) {
  const times = {
    start: landed - lead,
    setAt:
      lines.length === 1 ? [landed] : [landed - lead * SECOND_WALL, landed],
    end: landed + out,
  };
  const worst = (spots, boxes) =>
    Math.max(0, ...spots.flatMap((s) => boxes.map((b) => covers(s, b))));
  const over = (share) => Math.max(0, share - HAND_PAWN_SLIVER);
  /** The part of the way of `h` in [from, to): what it covers, its cost. */
  const part = (h, from, to, pawns, extra) => {
    const spots = [];
    for (let t = from; t < to - 1e-6; t += FRAME) {
      const at = handAt(h, t);
      if (at) spots.push({ ...at, pitch });
    }
    const wayShare = worst(spots, pawns);
    const namedShare = worst(spots, named);
    return {
      wayShare,
      namedShare,
      // A crossing costs more than the longest way and lean.
      cost:
        over(namedShare) * 100 +
        (wayShare > HAND_PAWN_SLIVER ? 12 + wayShare * 20 : 0) +
        extra,
    };
  };
  /** Of `values`, the one whose part of the way costs the least. */
  const cheapest = (values, partOf) =>
    values
      .map((value) => ({ value, ...partOf(value) }))
      .reduce((a, b) => (b.cost < a.cost ? b : a));
  const sides = /** @type {Side[]} */ (Object.keys(SIDES));
  const options = sides.flatMap((side) =>
    [1, -1, 2, -2].map((lean) => {
      const mirror = Math.sign(lean);
      const h = {
        lines,
        side,
        enter: side,
        leave: side,
        bow: 0,
        mirror,
        turn: SIDES[side].turn + TILTS[Math.abs(lean) - 1] * mirror,
        grips: lines.map((l) => gripOf(l, side)),
        pitch,
        view,
        ...times,
      };
      const first = h.grips[0];
      const last = h.grips[h.grips.length - 1];
      const down = h.grips.map((at) => ({
        ...at,
        turn: h.turn,
        mirror,
        pitch,
      }));
      // The board changes to the position after the move at the landing.
      const pawnShare = Math.max(
        worst(down.slice(0, -1), before),
        worst(down.slice(-1), after),
      );
      const cut = Math.max(
        ...h.grips.map((g) => Math.max(0, 1.1 - wayOut(g, side, pitch, view))),
      );
      const wayTo = (g, edge) =>
        wayOut(g, edge, pitch, view) + (edge === side ? 0 : 2);
      const enter = cheapest(edgesFor(side), (edge) =>
        part(
          { ...h, enter: edge },
          h.start,
          h.setAt[0],
          before,
          wayTo(first, edge),
        ),
      );
      const between = cheapest(lines.length > 1 ? BOWS : [0], (bow) =>
        part({ ...h, bow }, h.setAt[0], landed, before, Math.abs(bow)),
      );
      const leave = cheapest(edgesFor(side), (edge) =>
        part({ ...h, leave: edge }, landed, h.end, after, wayTo(last, edge)),
      );
      const parts = [enter, between, leave];
      return {
        ...h,
        enter: enter.value,
        bow: between.value,
        leave: leave.value,
        pawnShare,
        namedShare: Math.max(...parts.map((p) => p.namedShare)),
        wayShare: Math.max(...parts.map((p) => p.wayShare)),
        score:
          over(pawnShare) * 1000 +
          cut * 20 +
          Math.abs(lean) +
          parts.reduce((sum, p) => sum + p.cost, 0),
      };
    }),
  );
  return options.reduce((a, b) => (b.score < a.score ? b : a));
}

/**
 * The hand `h` (planHand) at second `t`, or null: its place, turn, size and
 * pose (stage.html paintHands), the wall it holds, and the walls it has set
 * that the board's own picture does not show yet.
 * @param {Hand} h
 * @param {number} t
 * @returns {Point & {
 *   turn: number, mirror: number, lift: number, open: number,
 *   held: WallLine | null, set: WallLine[],
 * } | null}
 */
export function handAt(h, t) {
  if (t < h.start - 1e-6 || t >= h.end - 1e-6) return null;
  const away = (g, edge) => {
    const { dx, dy } = SIDES[edge];
    const d = wayOut(g, edge, h.pitch, h.view) + 1.05;
    return { x: g.x + dx * d * h.pitch.x, y: g.y + dy * d * h.pitch.y };
  };
  const last = h.setAt.length - 1;
  const next = h.setAt.findIndex((s) => t < s - 1e-6);
  const landed = next === -1;
  // The share of [from, to] that has passed at `s`.
  const span = (s, from, to) => clamp01((s - from) / Math.max(1e-6, to - from));
  let from;
  let to;
  let k;
  let open;
  let lift;
  if (landed) {
    // It lets go, then leaves.
    const x = span(t, h.setAt[last] + LET_GO, h.end);
    from = h.grips[last];
    to = away(from, h.leave);
    k = x * x;
    open = span(t + FRAME, h.setAt[last], h.setAt[last] + LET_GO);
    lift = clamp01(x * 4);
  } else if (next === 0) {
    const x = span(t, h.start, h.setAt[0]);
    to = h.grips[0];
    from = away(to, h.enter);
    k = easeOut(clamp01(x / 0.82));
    open = 0;
    // It comes in high, and presses the wall down at the end.
    lift = 1 - clamp01((x - 0.72) / 0.28);
  } else {
    const set = h.setAt[next - 1];
    // With little time it lets go sooner, so the next wall is seen coming.
    const letGo = Math.min(LET_GO, (h.setAt[next] - set) / 3);
    const x = span(t, set + letGo, h.setAt[next] - FRAME);
    from = h.grips[next - 1];
    to = h.grips[next];
    k = easeInOut(x);
    open = t < set + letGo - 1e-6 ? 1 : 0;
    lift = Math.sin(Math.PI * x);
  }
  // Between two walls the way may bow, square to the line between them.
  const bow = landed || next === 0 ? 0 : h.bow * Math.sin(Math.PI * k);
  const run = [(to.x - from.x) / h.pitch.x, (to.y - from.y) / h.pitch.y];
  const length = Math.hypot(...run) || 1;
  const at = {
    x: mix(from.x, to.x, k) - ((bow * run[1]) / length) * h.pitch.x,
    y: mix(from.y, to.y, k) + ((bow * run[0]) / length) * h.pitch.y,
  };
  const holds = landed || (next > 0 && open === 1) ? null : next;
  const grip = holds === null ? null : h.grips[holds];
  return {
    ...at,
    turn: h.turn,
    mirror: h.mirror,
    lift,
    open,
    held:
      holds === null
        ? null
        : h.lines[holds].map((v, i) =>
            i % 2 === 0 ? v - grip.x + at.x : v - grip.y + at.y,
          ),
    set: landed ? [] : h.lines.slice(0, next),
  };
}

/**
 * When a hand may come in: from the last thing on screen that it waits for
 * to its move's landing. `free`: from when the frames before the landing
 * show a plain position; `pictures`: the overlays' windows ({ start, end },
 * end null while open). A picture that ends by about the landing goes
 * first; one that stays up through the move (a loading bar, a fast-forward's
 * picture) lies over the hand.
 * @param {{
 *   landed: number, free: number,
 *   pictures: { start: number, end: number | null }[],
 * }} t
 * @returns {number}
 */
export function handRoom({ landed, free, pictures }) {
  return Math.max(
    free,
    ...pictures
      .filter(
        (w) => w.start < landed && w.end !== null && w.end <= landed + 0.5,
      )
      .map((w) => w.end),
  );
}
