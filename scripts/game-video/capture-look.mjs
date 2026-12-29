import { comesFrom } from "./turn.mjs";

/**
 * The capture picture (Wall Game Director, 2026-10-29, "B+A"): on the last
 * board of a CAUGHT game, the catcher on the caught pawn, both bigger than
 * the page's two small pawns, as boxes {x, y, w, h} in cells of the caught
 * pawn's cell. INSIDE stays in the cell, so it covers no wall: at the
 * capture the walls are the story. (Only the tips of the propeller hat and of
 * the crown reach 0.07 cell over its top edge.) POUNCE leaves the cell, so it
 * is used only where it covers no wall, no other pawn and no edge. Both are
 * drawn for a catcher on the right; one on the left mirrors them (catcherSides).
 * In the daily look the last step glides into this picture (turn.mjs catchGlide, C111).
 * The boxes mirror, the drawings do not: a cat has its tail on its right, so
 * from the left the tail lies towards the mouse. The cat stands so high that
 * both X eyes of the caught mouse are whole, at least 3 px of a 1080 px video
 * away from any part of any cat, on both sides, and it still covers a part of
 * the mouse (Wall Game Director, 2026-12-29). capture-look.test measures that
 * on the site's drawings.
 * With no glide, the catcher lands over CAPTURE_POUNCE_SECONDS as the move
 * lands, with its click: it grows from its feet to its box, so it never
 * covers more than the box.
 *
 * KEEP THIS LOOK (Nil, 2026-12-07, C96, on lab-2026-12-07-23: "for the
 * mouse capture, i like that the cat and mouse don't get small. the cat
 * mouse just appears on top of the mouse one ... keep doing that"). Neither
 * pawn shrinks to the page's small two-on-a-cell size, and the catcher is
 * drawn over the caught pawn (stage.html #capCat after #capMouse). The
 * renderer keeps the picture under every ending. capture-look.test
 * holds the sizes and the order; a change that shrinks them needs Nil.
 */
export const CAPTURE_INSIDE = {
  mouse: { x: 0, y: 0.41, w: 0.62, h: 0.62 },
  cat: { x: 0.2, y: -0.07, w: 0.8, h: 0.8 },
};
export const CAPTURE_POUNCE = {
  mouse: { x: 0, y: 0.1, w: 0.9, h: 0.9 },
  cat: { x: 0.38, y: -0.56, w: 1.15, h: 1.15 },
};
/**
 * A layout's boxes on the board, for a catcher on `side` of the caught pawn.
 * @param {typeof CAPTURE_INSIDE} layout
 * @param {"left" | "right"} side
 * @param {{ x: number, y: number, size: number }} cell its top left corner
 * @returns {typeof CAPTURE_INSIDE}
 */
export const layoutOn = (layout, side, { x, y, size }) => {
  const on = (b) => ({
    x: x + (side === "left" ? 1 - b.x - b.w : b.x) * size,
    y: y + b.y * size,
    w: b.w * size,
    h: b.h * size,
  });
  return { mouse: on(layout.mouse), cat: on(layout.cat) };
};
/**
 * The arrow of a step that POUNCE's catcher stands on (catcherOnArrow): it would
 * cover most of its head (Wall Game Director, 2026-12-25:
 * then a shorter arrow, never a cat moved back). In cells from middle to
 * middle: how much sooner it ends, and how much further back a step of one
 * cell starts, inside its old cell, so that a piece of the shaft stays.
 */
export const CAPTURE_POUNCE_ARROW = { trim: 0.2, back: 0.2 };
/**
 * Whether the arrow ends under POUNCE's catcher: the step comes from its side,
 * or straight from above, where its head is. With a corner just above, a
 * shorter arrow would have its head in the bend and look broken: it stays
 * whole, and the cat covers half of the head.
 * @param {"left" | "right"} side the side that the catcher takes
 * @param {{ x: number, y: number }[]} points the step's way, cell by cell
 */
export const catcherOnArrow = (side, points) => {
  const from = comesFrom(points);
  const straight = points.every((p) => Math.abs(p.x - points[0].x) < 1e-6);
  return from === side || (from === "above" && straight);
};
export const CAPTURE_POUNCE_SECONDS = 0.15;
/**
 * The sides of the caught pawn that the catcher may take, the best first.
 * `from`: the side the last move came from, or null (from above or below).
 * A catcher that moves lands on the side it comes from, or on the other one
 * where POUNCE covers something there. Where the caught pawn walks in, the
 * catcher takes the far side only: the pawn stops on the side it comes from.
 * It used to go behind the cat and come out beyond it, as if it got through
 * (Wall Game Director, 2026-12-26, lab-2026-12-19-41: "the exit was the
 * cat").
 * @param {{ from: "left" | "right" | null, walkIn: boolean }} move
 * @returns {("left" | "right")[]}
 */
export const catcherSides = ({ from, walkIn }) => {
  if (walkIn && from) return [from === "left" ? "right" : "left"];
  return from === "left" ? ["left", "right"] : ["right", "left"];
};
