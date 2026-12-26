/**
 * The board pictures of a render in the look of C111 (turn.mjs), made from
 * the captured ones on a page with no network:
 *   arrow  the position with the strong arrow of the move that led to it,
 *          in place of the page's faint one: what the video shows;
 *   plain  the position with no arrow: from the start of the next turn;
 *   gone   the position without the pawns that move next, and without
 *          those that get another size as they do: under their glide.
 * A cell is cleaned with the same cell of a board where it is empty, a gap
 * between two cells with the start board's (cleanPlan), and the pawns that
 * stay are drawn again from their own art at the places the page gave them.
 */

/** How wide a strip of a gap is cleaned, in cells: the page's arrow's head. */
const GAP_WIDTH = 0.5;

/** The page's cell, in its CSS pixels, that LABEL_CORNER was measured on. */
export const LABEL_CELL = 48;
/**
 * The corner of a cell that holds its label ("f", "6"), in the page's CSS
 * pixels: the label has one size on every board. Measured on 41 captures
 * (2026-12-26): a letter takes 9.0 x 12.0 of it, and the small pawns of a
 * shared cell of LABEL_CELL start 14.5 from its top and bottom.
 */
export const LABEL_CORNER = { x: 10, y: 13 };

/**
 * The drawing steps of one board's picture, in shares of the picture.
 * `at` places a cell's middle, `cell` is a cell's size, `pitch` the way to
 * the next one, `label` the corner that holds a label (LABEL_CORNER).
 * `pawns`: [{ cell, src, x, y, w, h }] what stands on `cells`.
 * @param {{
 *   clean: ReturnType<typeof import("./turn.mjs").cleanPlan>,
 *   cells: number[][], gaps: number[][][], arrows: string[],
 *   pawns: { cell: number[], src: string, x: number, y: number, w: number, h: number }[],
 *   at: (cell: number[]) => { x: number, y: number },
 *   cell: { x: number, y: number }, pitch: { x: number, y: number },
 *   label: { x: number, y: number },
 * }} board
 */
export const boardSteps = ({
  clean,
  cells,
  gaps,
  arrows,
  pawns,
  at,
  cell,
  pitch,
  label,
}) => {
  const box = (p, w, h) => [p.x - w / 2, p.y - h / 2, w, h];
  const on = new Set(cells.map((c) => c.join()));
  return [
    ...cells.map((c) => ({
      do: "cell",
      from: clean.from(c),
      corners: clean.corners(c) ?? 0,
      label: [label.x, label.y],
      box: box(at(c), cell.x, cell.y),
    })),
    ...gaps.map(([a, b]) => {
      const [p, q] = [at(a), at(b)];
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const across = a[0] === b[0];
      return {
        do: "gap",
        from: 0,
        box: across
          ? box(mid, pitch.x - cell.x, GAP_WIDTH * pitch.y)
          : box(mid, GAP_WIDTH * pitch.x, pitch.y - cell.y),
      };
    }),
    ...arrows.map((svg) => ({ do: "svg", svg })),
    ...pawns
      .filter((p) => on.has(p.cell.join()))
      .map(({ src, x, y, w, h }) => ({
        do: "pawn",
        src,
        box: [x - w / 2, y - h / 2, w, h],
      })),
  ];
};

/**
 * In the page: load the pictures once ({ name: data URL }), then paint each
 * board's steps over its captured picture; returns its PNG in base64.
 */
export const loadPictures = async (urls) => {
  const load = async (url) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  };
  window.__pictures ??= new Map();
  await Promise.all(
    Object.entries(urls).map(async ([name, url]) =>
      window.__pictures.set(name, await load(url)),
    ),
  );
};
export const paintBoard = async ({ board, steps }) => {
  const pictures = window.__pictures;
  const base = pictures.get(`board${board}`);
  const [W, H] = [base.naturalWidth, base.naturalHeight];
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.drawImage(base, 0, 0);
  for (const s of steps) {
    if (s.do === "svg") {
      const img = new Image();
      img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 1000 1000" preserveAspectRatio="none">${s.svg}</svg>`)}`;
      await img.decode();
      g.drawImage(img, 0, 0, W, H);
      continue;
    }
    const [x, y, w, h] = s.box.map((v, i) => v * (i % 2 === 0 ? W : H));
    if (s.do === "pawn") {
      // On whole pixels, as the page draws it.
      g.drawImage(
        pictures.get(s.src),
        ...[x, y, w, h].map((v) => Math.round(v)),
      );
      continue;
    }
    // Whole pixels, so a copied edge stays sharp.
    const [x0, y0] = [Math.floor(x), Math.floor(y)];
    const [x1, y1] = [Math.ceil(x + w), Math.ceil(y + h)];
    const copy = (from, a, b, c, d) =>
      g.drawImage(pictures.get(`board${from}`), a, b, c, d, a, b, c, d);
    if (s.from !== null) {
      copy(s.from, x0, y0, x1 - x0, y1 - y0);
      continue;
    }
    // No board has this cell empty: its own colour, and its label's corner.
    // The colour is the top right corner's: the page's faint arrow crosses
    // the middle of an edge, and the label is at the top left or bottom right.
    copy(s.corners, x0, y0, x1 - x0, y1 - y0);
    const probe = g.getImageData(
      Math.round(x + w * 0.95),
      Math.round(y + h * 0.05),
      1,
      1,
    ).data;
    g.fillStyle = `rgb(${probe[0]},${probe[1]},${probe[2]})`;
    const pad = 2;
    const [cw, ch] = [Math.round(s.label[0] * W), Math.round(s.label[1] * H)];
    g.fillRect(x0 + pad, y0 + pad, x1 - x0 - 2 * pad, y1 - y0 - 2 * pad);
    // The cell's edge is the page's, but for the arrow in its middle: each
    // side is one pixel of it, from beside the corner, drawn along the side.
    const cells = pictures.get(`board${s.corners}`);
    const [right, below] = [x1 - x0 - 2 * cw, y1 - y0 - 2 * ch];
    for (const top of [y0, y1 - pad]) {
      g.drawImage(cells, x0 + cw, top, 1, pad, x0 + cw, top, right, pad);
    }
    for (const left of [x0, x1 - pad]) {
      g.drawImage(cells, left, y0 + ch, pad, 1, left, y0 + ch, pad, below);
    }
    copy(s.corners, x0, y0, cw, ch);
    copy(s.corners, x1 - cw, y1 - ch, cw, ch);
  }
  return canvas.toDataURL("image/png").split(",")[1];
};
