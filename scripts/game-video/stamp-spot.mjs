/**
 * Where a stamp word goes on the board (Wall Game PM audit item 4: "NOPE"
 * covered both cats it was about). Of three bands - the top, the middle and
 * the bottom of the board - the word takes the one where its box covers the
 * least of what the move is about; on a tie, the band where it slams in
 * from the largest size (Wall Game Director, 2026-10-29: a flat slam is a
 * weak beat), then the band farther from the move's cell, and then the
 * earlier band.
 *
 * The word slams in from `punchFrom` times its size down to it, grown
 * about its centre. Its `pop` is the largest size, from 1 to punchFrom, at
 * which it covers nothing it does not cover at rest; the stage starts the
 * slam there (Wall Game Director, 2026-10-29: "WALLED" on 8FroT1GU ply 12
 * covered a third of the red mouse for two frames as it popped).
 *
 * Every box is [x0, y0, x1, y1] on the board image (0..1).
 *   size      {w, h}: the word's box at rest, measured (stage.html
 *             __stampBox), as a share of the board
 *   pad       the board image's margin around the grid (0..1)
 *   avoid     the boxes the word should not hide: the pawns the page drew
 *             (their measured boxes), the move's cell and walls
 *   cellArea  the area of one cell, so `covered` reads in cells
 *   focus     {x, y}: the centre of the move's cell, or null
 *   punchFrom how big the slam starts (stage.html punch at its start)
 *
 * Returns { at: the word's centre {x, y}, band, covered: the area it hides,
 * in cells, pop }.
 */
export const stampSpot = ({ size, pad, avoid, cellArea, focus, punchFrom }) => {
  const overlap = (a, b) =>
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  let best = null;
  for (const [band, y] of [
    ["top", pad + size.h / 2],
    ["middle", 0.5],
    ["bottom", 1 - pad - size.h / 2],
  ]) {
    const box = [
      0.5 - size.w / 2,
      y - size.h / 2,
      0.5 + size.w / 2,
      y + size.h / 2,
    ];
    const covered =
      avoid.reduce((sum, b) => sum + overlap(box, b), 0) / cellArea;
    // The word, grown by s about its centre, reaches box b once s passes
    // both of its distances to b over its half sizes; a box it covers at
    // rest sets no limit.
    const reach = ([x0, y0, x1, y1]) => {
      const dx = Math.max(x0 - 0.5, 0.5 - x1, 0);
      const dy = Math.max(y0 - y, y - y1, 0);
      const s = Math.max(dx / (size.w / 2), dy / (size.h / 2));
      return s >= 1 ? s : Infinity;
    };
    const pop = Math.min(punchFrom, ...avoid.map(reach));
    const away = focus ? Math.abs(focus.y - y) : 0;
    const same = (a, b) => Math.abs(a - b) <= 1e-9;
    if (
      !best ||
      covered < best.covered - 1e-9 ||
      (same(covered, best.covered) &&
        (pop > best.pop + 1e-9 ||
          (same(pop, best.pop) && away > best.away + 1e-9)))
    ) {
      best = { at: { x: 0.5, y }, band, covered, pop, away };
    }
  }
  return {
    at: best.at,
    band: best.band,
    covered: best.covered,
    pop: best.pop,
  };
};

/** A replay ending's word: its least sizes, and the slam it looks for. */
export const FINISH_MIN_FIT = 0.6;
export const FINISH_CLEAR_FIT = 0.8;
const FINISH_POP = 1.5;

/**
 * Where the word of a replay ending goes ("CAUGHT"), over the board as its
 * camera ends (camera-beats.mjs replayCamera). It hides nothing of the
 * catch (Wall Game Director, 2026-12-26: at the board's middle it lay on
 * both pawns): of all places on the board, the one that covers no box of
 * `keep`, then the least of `avoid`, then with the fuller slam, then the
 * nearest to the middle. A word with no such place shrinks, down to
 * FINISH_MIN_FIT of its size; to come off a box of `avoid`, only down to
 * FINISH_CLEAR_FIT.
 *   size      {w, h}: the word's box at rest at full size, a share of the
 *             board (stage.html __stampBox)
 *   pad       how far it stays from the board's edge
 *   keep      boxes it never hides: the catch, the badge, the credit
 *   avoid     boxes it hides only when it must: the arrows, other pawns
 *   punchFrom how big the slam starts (stage.html punch at its start)
 * Boxes are {x0, y0, x1, y1} on the board as shown (0..1).
 *
 * Returns { at: its centre, fit: its size, pop: where its slam starts,
 * covered: the area of `keep` that it hides, 0 but where nothing is free }.
 * @typedef {{ x0: number, y0: number, x1: number, y1: number }} Box
 * @param {{
 *   size: { w: number, h: number },
 *   pad: number,
 *   keep: Box[],
 *   avoid: Box[],
 *   punchFrom: number,
 * }} position
 * @returns {{ at: { x: number, y: number }, fit: number, pop: number, covered: number }}
 */
export const finishSpot = ({ size, pad, keep, avoid, punchFrom }) => {
  const STEP = 0.01;
  /** Places from `half` in from both edges, the middle one always. */
  const along = (/** @type {number} */ half) => {
    const room = Math.max(0, 0.5 - pad - half);
    const n = Math.floor(room / STEP + 1e-9);
    return Array.from({ length: 2 * n + 1 }, (_, i) => 0.5 + (i - n) * STEP);
  };
  /** The best place for the word at `fit` of its size. */
  const bestAt = (/** @type {number} */ fit) => {
    const hw = (size.w * fit) / 2;
    const hh = (size.h * fit) / 2;
    const spots = along(hh).flatMap((y) =>
      along(hw).map((x) => {
        const hides = (/** @type {Box[]} */ boxes) =>
          boxes.reduce(
            (sum, b) =>
              sum +
              Math.max(0, Math.min(x + hw, b.x1) - Math.max(x - hw, b.x0)) *
                Math.max(0, Math.min(y + hh, b.y1) - Math.max(y - hh, b.y0)),
            0,
          );
        // The size at which the slam first reaches a box it keeps off.
        const reach = (/** @type {Box} */ b) =>
          Math.max(
            Math.max(b.x0 - x, x - b.x1) / hw,
            Math.max(b.y0 - y, y - b.y1) / hh,
          );
        return {
          at: { x, y },
          fit,
          pop: Math.max(1, Math.min(punchFrom, ...keep.map(reach))),
          covered: hides(keep),
          soft: hides(avoid),
          away: Math.hypot(x - 0.5, y - 0.5),
        };
      }),
    );
    const rank = (/** @type {(typeof spots)[0]} */ s) => [
      s.covered,
      s.soft,
      -Math.min(s.pop, FINISH_POP),
      s.away,
    ];
    return spots.reduce((a, b) => {
      const [ra, rb] = [rank(a), rank(b)];
      const k = ra.findIndex((v, n) => Math.abs(v - rb[n]) > 1e-6);
      return k >= 0 && rb[k] < ra[k] ? b : a;
    });
  };
  const all = [];
  for (let k = 100; k >= FINISH_MIN_FIT * 100; k -= 5)
    all.push(bestAt(k / 100));
  const free = all.filter((s) => s.covered <= 1e-6);
  const { at, fit, pop, covered } =
    free.find((s) => s.soft <= 1e-6 && s.fit >= FINISH_CLEAR_FIT) ??
    free[0] ??
    all[all.length - 1];
  return { at, fit, pop, covered };
};

/**
 * The edge of the board the puzzle's question settles on, after it shows
 * large over the position (Nil, 2026-12-05, C92: the question at the
 * action). An edge row with a pawn in it is out (`blocked`). Of the others,
 * the one where the question crosses the fewest walls, as a wall under it is
 * part of the puzzle (Wall Game Director, 2026-12-22: 5nhNuoZs's question
 * crossed >d8 and >f8); on a tie, the top.
 *   size     {w, h}: the question's box at the edge, measured (stage.html
 *            __askFit), and `inset`, its distance from that edge, as shares
 *            of the board image
 *   walls    the drawn walls, {x0, y0, x1, y1, what} on the board image
 *   blocked  {top, bottom}: whether a pawn stands in that row
 *
 * Returns { edge, crossed: the walls it crosses }, or null when both rows
 * hold a pawn.
 * @typedef {{ x0: number, y0: number, x1: number, y1: number, what: string }} WallBox
 * @param {{
 *   size: { w: number, h: number, inset: number },
 *   walls: WallBox[],
 *   blocked: { top: boolean, bottom: boolean },
 * }} position
 * @returns {{ edge: "top" | "bottom", crossed: WallBox[] } | null}
 */
export const askEdge = ({ size, walls, blocked }) => {
  const x0 = 0.5 - size.w / 2;
  const x1 = 0.5 + size.w / 2;
  /** @type {{ edge: "top" | "bottom", crossed: WallBox[] } | null} */
  let best = null;
  for (const edge of /** @type {const} */ (["top", "bottom"])) {
    if (blocked[edge]) continue;
    const y0 = edge === "top" ? size.inset : 1 - size.inset - size.h;
    const crossed = walls.filter(
      (w) => w.x0 < x1 && w.x1 > x0 && w.y0 < y0 + size.h && w.y1 > y0,
    );
    if (!best || crossed.length < best.crossed.length) best = { edge, crossed };
  }
  return best;
};
