/**
 * One turn as the viewer sees it (CASES C111, Nil, 2026-12-25: "placing the
 * walls one by one instead of both at once is a good improvement. i think we
 * can keep that forever"; "Make sure that there's some separation between
 * each player's turn"; "its easy to miss that a pawn is moving"). A turn has
 * one or two pieces: a pawn's step (of one or two cells) or a wall. Each
 * lands alone, the steps first: a wall never opens a way, so that order is
 * always legal. A pawn glides to its cell, and a wall that no hand brings
 * (hand.mjs) grows into its slot.
 *
 * The last piece lands on the move's own landing, so the counter, the
 * payoff and the memes keep their time; the first one lands PIECE_GAP
 * before it, over the end of the position before the move.
 *
 * Pure: no page, no files. Points are fractions of the board image, times
 * are seconds of the video.
 */

/** @typedef {{ x: number, y: number }} Point */

/** Seconds between the two landings of one turn. */
export const PIECE_GAP = 0.15;
/** The least from a turn's last landing to the next turn's first one. */
export const TURN_GAP = 0.5;
/** The next turn's hand comes on the board this long after a landing. */
export const HAND_WAIT = 0.2;
/** Seconds a pawn glides, and a wall grows into its slot. */
export const GLIDE_SECONDS = 0.25;
export const GROW_SECONDS = 0.1;

const takes = (steps, walls) => [
  ...Array(steps).fill(GLIDE_SECONDS),
  ...Array(walls).fill(GROW_SECONDS),
];
/** How long before the last landing each piece starts. */
const starts = (seconds, gap) =>
  seconds.map((s, i) => s + gap * (seconds.length - 1 - i));

/** The seconds a turn of `steps` steps and `walls` walls takes to land. */
export const turnSeconds = (steps, walls, gap = PIECE_GAP) =>
  Math.max(0, ...starts(takes(steps, walls), gap));

/**
 * When each piece of a turn starts and lands: the steps, then the walls, the
 * last at `landed`. With less `room` than it takes (a fast-forward), all of
 * it is shorter by the same share. `gap`: the seconds between two landings,
 * when a camera move goes between them (a lead zoom, render-game-video.mjs).
 * @param {{ steps: number, walls: number, landed: number, room: number, gap?: number }} turn
 * @returns {{ start: number, pieces: { kind: "step" | "wall", index: number, start: number, land: number }[] }}
 */
export const planTurn = ({ steps, walls, landed, room, gap = PIECE_GAP }) => {
  const seconds = takes(steps, walls);
  const whole = turnSeconds(steps, walls, gap);
  const k = whole > 0 ? Math.max(0, Math.min(1, room / whole)) : 0;
  const pieces = seconds.map((s, i) => {
    const land = landed - gap * k * (seconds.length - 1 - i);
    return {
      kind: /** @type {"step" | "wall"} */ (i < steps ? "step" : "wall"),
      index: i < steps ? i : i - steps,
      start: land - s * k,
      land,
    };
  });
  return { start: Math.min(landed, ...pieces.map((p) => p.start)), pieces };
};

/**
 * A turn's steps in the order they land: the page's order, but the step that
 * catches (it has the pawn that waits) is the last one, so that the picture of
 * the catch, the bite and the counter's 0 come together at the turn's end. With
 * a wall in the turn, the wall still lands after it (planTurn).
 * @template {{ waiting?: unknown }} S
 * @param {S[]} steps
 * @returns {S[]}
 */
export const catchLast = (steps) => [
  ...steps.filter((s) => !s.waiting),
  ...steps.filter((s) => s.waiting),
];

/**
 * A lead zoom's steps in the order they land: those its frame does not hold
 * go first, on the whole board, before the camera pushes in.
 * @template S
 * @param {S[]} steps
 * @param {(step: S) => boolean} inside
 * @returns {S[]}
 */
export const outsideFirst = (steps, inside) => [
  ...steps.filter((s) => !inside(s)),
  ...steps.filter((s) => inside(s)),
];

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeInOut = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
const easeOut = (x) => 1 - (1 - x) ** 2;

/** How far a piece is at `t`: 0 before it starts, 1 once it has landed. */
export const progressAt = ({ kind, start, land }, t) => {
  if (t >= land - 1e-6) return 1;
  const x = clamp01((t - start) / Math.max(1e-6, land - start));
  return kind === "step" ? easeInOut(x) : easeOut(x);
};

/**
 * The point `k` (0..1) of the way along `points`, and the way to it.
 * @param {Point[]} points
 * @param {number} k
 * @returns {{ at: Point, way: Point[] }}
 */
export const alongWay = (points, k) => {
  const legs = points
    .slice(1)
    .map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let left = legs.reduce((a, b) => a + b, 0) * clamp01(k);
  const way = [points[0]];
  for (let i = 0; i < legs.length; i += 1) {
    const [a, b] = [points[i], points[i + 1]];
    if (left <= legs[i] || i === legs.length - 1) {
      const f = legs[i] > 0 ? Math.min(1, left / legs[i]) : 1;
      way.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
      break;
    }
    way.push(b);
    left -= legs[i];
  }
  return { at: way[way.length - 1], way };
};

/**
 * Where the turn's steps are at `t`: each step with how far it is, its
 * point, and the way to it.
 * @template {{ points: Point[] }} S
 * @param {S[]} steps
 * @param {ReturnType<typeof planTurn>["pieces"]} pieces
 * @param {number} t
 */
export const stepsAt = (steps, pieces, t) =>
  pieces
    .filter((p) => p.kind === "step")
    .map((p) => {
      const step = steps[p.index];
      const k = progressAt(p, t);
      return { step, k, ...alongWay(step.points, k) };
    });

/** @typedef {{ x: number, y: number, w: number, h: number }} Spot a pawn's middle and size */

/**
 * A pawn on its way: from its own place and size to those it lands with. Both
 * can be off the middle of their cell (two pawns in one, or a catch).
 * @param {{ from: Spot, to: Spot, start: Point, goal: Point, at: Point, k: number }} step
 *   `start`, `goal`: the middles of its first and last cell
 * @returns {Spot}
 */
export const glideSpot = ({ from, to, start, goal, at, k }) => {
  const mix = (a, b) => a + (b - a) * k;
  return {
    x: at.x + mix(from.x - start.x, to.x - goal.x),
    y: at.y + mix(from.y - start.y, to.y - goal.y),
    w: mix(from.w, to.w),
    h: mix(from.h, to.h),
  };
};

/**
 * The capture picture (capture-look.mjs) while the last step glides (C96,
 * C111): the pawn that moves runs into its place in the picture, and the one
 * that waits goes to its own, each from its size on the board before. So
 * neither gets the page's small size, and nothing jumps as the step lands.
 * @template {{ cat: Spot, mouse: Spot }} P
 * @param {{
 *   picture: P, mover: "cat" | "mouse",
 *   step: Omit<Parameters<typeof glideSpot>[0], "to">, waiting: Spot,
 * }} c the picture's boxes by their top left corners
 * @returns {P}
 */
export const catchGlide = ({ picture, mover, step, waiting }) => {
  const other = mover === "cat" ? "mouse" : "cat";
  const middle = (b) => ({ ...b, x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const corner = (b) => ({ ...b, x: b.x - b.w / 2, y: b.y - b.h / 2 });
  const run = glideSpot({ ...step, to: middle(picture[mover]) });
  const { goal, k } = step;
  const stay = glideSpot({
    from: waiting,
    to: middle(picture[other]),
    start: goal,
    goal,
    at: goal,
    k,
  });
  return { ...picture, [mover]: corner(run), [other]: corner(stay) };
};

/**
 * The middle of a pawn's ring (C106): the pawn's own point while it glides,
 * else its cell.
 * @param {{ player: number, type: string, at: Point }[] | undefined} moving
 * @param {{ player: number, type: string }} pawn
 * @param {Point} cell
 * @returns {Point}
 */
export const ringPoint = (moving, { player, type }, cell) =>
  moving?.find((m) => m.player === player && m.type === type)?.at ?? cell;

/**
 * A pawn's way with each cell it crosses: a straight step of two has one.
 * @param {number[][]} way
 * @returns {number[][]}
 */
export const everyCell = (way) =>
  way.flatMap((cell, i) => {
    if (i === 0) return [cell];
    const [a, b] = way[i - 1];
    const n = Math.max(Math.abs(cell[0] - a), Math.abs(cell[1] - b));
    return Array.from({ length: n }, (_, j) => [
      a + ((cell[0] - a) * (j + 1)) / n,
      b + ((cell[1] - b) * (j + 1)) / n,
    ]);
  });

/**
 * A wall's line ([x1, y1, x2, y2]) grown to `k` from its middle.
 * @param {number[]} line
 * @param {number} k
 * @returns {number[]}
 */
export const grownWall = ([x1, y1, x2, y2], k) => {
  const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
  const at = (v, m) => m + (v - m) * k;
  return [at(x1, mx), at(y1, my), at(x2, mx), at(y2, my)];
};

/**
 * The arrow of a pawn's step, in cells (C111: the page's own arrow is 0.1
 * wide and faint, "really subtle compared to the giant hands"): its shaft,
 * the white line round it (as the hand has), its head, and how far from the
 * new cell's middle it ends, so the pawn's art stays free. `round` rounds the
 * head's corners.
 */
const ARROW = {
  shaft: 0.22,
  edge: 0.07,
  head: 0.5,
  length: 0.3,
  clear: 0.3,
  round: 0.04,
};

/**
 * A step's arrow as SVG, in a picture 1000 wide and high: from the old
 * cell's middle to the new cell's near side. `head` false: only the way so
 * far, behind a pawn that still glides. `cell`: a cell's width when the arrow
 * must stay out of the new cell (a catch: its two pawns fill the cell).
 * `trim`: it ends so many cells sooner (capture-look.mjs CAPTURE_POUNCE_ARROW).
 * @param {{ points: Point[], color: string, pitch: number, head?: boolean, cell?: number, trim?: number }} arrow
 */
export const arrowSvg = ({
  points,
  color,
  pitch,
  head = true,
  cell,
  trim = 0,
}) => {
  const clear =
    (cell === undefined
      ? ARROW.clear
      : cell / pitch / 2 + ARROW.edge + ARROW.round / 2) + trim;
  const u = pitch * 1000;
  const p = points.map(({ x, y }) => [x * 1000, y * 1000]);
  const [end, from] = [p[p.length - 1], p[p.length - 2]];
  const run = Math.hypot(end[0] - from[0], end[1] - from[1]);
  if (run < 1e-6) return "";
  const dir = [(end[0] - from[0]) / run, (end[1] - from[1]) / run];
  const back = (d) => [end[0] - dir[0] * d, end[1] - dir[1] * d];
  const base = head ? back((clear + ARROW.length) * u) : end;
  const way = `M ${[...p.slice(0, -1), base].map((q) => q.map((v) => v.toFixed(1)).join(" ")).join(" L ")}`;
  const tip = back(clear * u);
  const side = (s) => [
    base[0] - dir[1] * s * (ARROW.head / 2) * u,
    base[1] + dir[0] * s * (ARROW.head / 2) * u,
  ];
  const tri = `M ${[side(1), tip, side(-1)].map((q) => q.map((v) => v.toFixed(1)).join(" ")).join(" L ")} Z`;
  const line = (w, c) =>
    `<path d="${way}" fill="none" stroke="${c}" stroke-width="${(w * u).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const point = (w, c) =>
    `<path d="${tri}" fill="${c}" stroke="${c}" stroke-width="${(w * u).toFixed(1)}" stroke-linejoin="round"/>`;
  return (
    line(ARROW.shaft + 2 * ARROW.edge, "#fff") +
    (head ? point(ARROW.round + 2 * ARROW.edge, "#fff") : "") +
    line(ARROW.shaft, color) +
    (head ? point(ARROW.round, color) : "")
  );
};

/**
 * The side that a step's last leg comes from.
 * @param {Point[]} points
 * @returns {"left" | "right" | "above" | "below"}
 */
export const comesFrom = (points) => {
  const [from, to] = points.slice(-2);
  if (Math.abs(to.x - from.x) <= Math.abs(to.y - from.y))
    return from.y < to.y ? "above" : "below";
  return from.x < to.x ? "left" : "right";
};

/**
 * A way whose first point is `by` further back, away from its second one.
 * @param {Point[]} points
 * @param {number} by
 * @returns {Point[]}
 */
export const startBack = ([a, b, ...rest], by) => {
  const run = Math.hypot(b.x - a.x, b.y - a.y);
  if (run < 1e-6) return [a, b, ...rest];
  const back = (v, w) => v - ((w - v) / run) * by;
  return [{ x: back(a.x, b.x), y: back(a.y, b.y) }, b, ...rest];
};

/**
 * What the board pictures need so that a pawn can glide and its strong
 * arrow can stand for the page's faint one: for each board (0 = the start),
 * the cells to clean, each from a board where that cell is empty and no
 * arrow crosses it (null: none is), and the gaps between two cells of the
 * way, from the start board. Walls are only added, so a gap that a pawn
 * walked through is clean there; one that the same turn then walled is drawn
 * from its own board (turn-boards.mjs). With no such board, the cell's corners (its
 * label) come from one where no pawn stands on it: the arrow of a pawn that
 * leaves for the first time on the last move starts in the middle. Else from
 * one where two pawns do: the page draws those small, off the corners.
 * @param {{ cells: number[][] }[]} boards the pawns' cells on each board
 * @param {number[][][][]} routes per board, the ways of the move that led to it
 */
export const cleanPlan = (boards, routes) => {
  const key = (c) => c.join();
  const busy = boards.map(
    (b, i) =>
      new Set([...b.cells.map(key), ...(routes[i] ?? []).flat().map(key)]),
  );
  const first = (test) => {
    const i = boards.findIndex((_, b) => test(b));
    return i === -1 ? null : i;
  };
  const pawnsOn = (cell, b) =>
    boards[b].cells.filter((c) => key(c) === key(cell)).length;
  return {
    from: (cell) => first((b) => !busy[b].has(key(cell))),
    corners: (cell) =>
      first((b) => pawnsOn(cell, b) === 0) ??
      first((b) => pawnsOn(cell, b) > 1),
    /** The gaps [cell, next cell] a board's ways cross. */
    gaps: (i) =>
      (routes[i] ?? []).flatMap((way) =>
        way.slice(1).map((cell, j) => [way[j], cell]),
      ),
    cells: (i) => [
      ...new Map((routes[i] ?? []).flat().map((c) => [key(c), c])).values(),
    ],
  };
};
