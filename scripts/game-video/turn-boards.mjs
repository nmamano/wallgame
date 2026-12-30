/**
 * The board pictures of a render in the look of C111 (turn.mjs), made from
 * the captured ones on a page with no network:
 *   arrow  the position with the strong arrow of the move that led to it,
 *          in place of the page's faint one: what the video shows;
 *   plain  the position with no arrow: from the start of the next turn;
 *   gone   the position without the pawns that move next, and without
 *          those that get another size as they do: under their glide.
 * A cell is cleaned with the same cell of a board where it is empty, a gap
 * between two cells with the start board's (cleanPlan), but for a gap where
 * the same turn put a wall after the step: that wall is on no board without
 * the page's arrow over it, so its middle is drawn from the wall beside the
 * arrow. The pawns that stay are drawn again from their own art at the places
 * the page gave them.
 * A pawn that only gets another face (pawn-faces.mjs) needs no clean cell: a
 * cell copied from another board brings the edge and the shadow of a wall that
 * stands there later. Its old shape gets the cell's colour, and the new
 * drawing goes on top.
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

const box = (p, w, h) => [p.x - w / 2, p.y - h / 2, w, h];
const picture = ({ src, x, y, w, h }) => ({ src, box: box({ x, y }, w, h) });
/**
 * The step that draws one pawn at its place.
 * @param {{ src: string, x: number, y: number, w: number, h: number }} p
 */
export const pawnStep = (p) => ({ do: "pawn", ...picture(p) });

/**
 * The drawing steps of one board's picture, in shares of the picture.
 * `walled`: whether a wall of this board stands in a gap.
 * `at` places a cell's middle, `cell` is a cell's size, `pitch` the way to
 * the next one, `label` the corner that holds a label (LABEL_CORNER).
 * `pawns`: [{ cell, src, x, y, w, h }] what stands on `cells`. `stood`: the
 * same for what the page drew on a captured board. `faces`: the pawns with
 * another face, `was` the drawing on the page; one on `cells` is in `pawns`.
 * @param {{
 *   clean: ReturnType<typeof import("./turn.mjs").cleanPlan>,
 *   cells: number[][], gaps: number[][][], arrows: string[],
 *   walled: (a: number[], b: number[]) => boolean,
 *   pawns: { cell: number[], src: string, x: number, y: number, w: number, h: number }[],
 *   at: (cell: number[]) => { x: number, y: number },
 *   cell: { x: number, y: number }, pitch: { x: number, y: number },
 *   label: { x: number, y: number },
 *   faces: { cell: number[], src: string, was: string, x: number, y: number, w: number, h: number }[],
 *   stood: (board: number) => { cell: number[], src: string, x: number, y: number, w: number, h: number }[],
 * }} board
 */
export const boardSteps = ({
  clean,
  cells,
  gaps,
  walled,
  arrows,
  pawns,
  at,
  cell,
  pitch,
  label,
  faces,
  stood,
}) => {
  const on = new Set(cells.map((c) => c.join()));
  return [
    ...cells.map((c) => {
      const corners = clean.corners(c) ?? 0;
      return {
        do: "cell",
        from: clean.from(c),
        corners,
        label: [label.x, label.y],
        stood: stood(corners)
          .filter((p) => p.cell.join() === c.join())
          .map(picture),
        box: box(at(c), cell.x, cell.y),
      };
    }),
    ...gaps.map(([a, b]) => {
      const [p, q] = [at(a), at(b)];
      const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const across = a[0] === b[0];
      return {
        // `down`: the wall of a step to the side stands upright.
        ...(walled(a, b)
          ? { do: "wall", down: across }
          : { do: "gap", from: 0 }),
        box: across
          ? box(mid, pitch.x - cell.x, GAP_WIDTH * pitch.y)
          : box(mid, GAP_WIDTH * pitch.x, pitch.y - cell.y),
      };
    }),
    ...faces
      .filter((p) => !on.has(p.cell.join()))
      .map((p) => ({
        do: "face",
        was: p.was,
        ...picture(p),
        cell: box(at(p.cell), cell.x, cell.y),
      })),
    ...arrows.map((svg) => ({ do: "svg", svg })),
    ...pawns.filter((p) => on.has(p.cell.join())).map(pawnStep),
  ];
};

/**
 * The pawns that a beat may shake alone on a board whose arrow ends or passes
 * under them: those on a cleaned cell, each the only one there. A shaking cell
 * took the arrow's tip with it, so the arrow broke (5Y3J ply 9, seen
 * 2026-12-28).
 * @template {{ cell: number[] }} P
 * @param {number[][]} cells the board's cleaned cells
 * @param {P[]} pawns
 * @returns {P[]}
 */
export const pawnsOnArrows = (cells, pawns) => {
  const cleaned = new Set(cells.map((c) => c.join()));
  return pawns.filter(
    (p) =>
      cleaned.has(p.cell.join()) &&
      pawns.filter((q) => q.cell.join() === p.cell.join()).length === 1,
  );
};

/**
 * In the page: load the pictures once ({ name: data URL }), then paint each
 * board's steps over its captured picture (`bare`: over nothing); returns its
 * PNG in base64, and in `far` the pictures of the pawns that the page drew on
 * the edge of the search or past it (offOf): a line of their old face can stay.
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
export const paintBoard = async ({ board, steps, bare = false }) => {
  const pictures = window.__pictures;
  const base = pictures.get(`board${board}`);
  const [W, H] = [base.naturalWidth, base.naturalHeight];
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  g.imageSmoothingQuality = "high";
  if (!bare) g.drawImage(base, 0, 0);
  const far = new Set();
  for (const s of steps) {
    if (s.do === "svg") {
      const img = new Image();
      img.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 1000 1000" preserveAspectRatio="none">${s.svg}</svg>`)}`;
      await img.decode();
      g.drawImage(img, 0, 0, W, H);
      continue;
    }
    const inPixels = (box) => box.map((v, i) => v * (i % 2 === 0 ? W : H));
    const [x, y, w, h] = inPixels(s.box);
    // On whole pixels, as the page draws it.
    const pawn = (on, { src, box }, dx = 0, dy = 0) => {
      const [px, py, pw, ph] = inPixels(box).map((v) => Math.round(v));
      on.drawImage(pictures.get(src), px + dx, py + dy, pw, ph);
    };
    if (s.do === "pawn") {
      pawn(g, s);
      continue;
    }
    // The page's colour of the cell at `box`, from its top right corner: its
    // faint arrow crosses the middle of an edge, and a label is at the top
    // left or the bottom right.
    const colourOf = ([a, b, c, d]) => {
      const [red, green, blue] = g.getImageData(
        Math.round(a + c * 0.95),
        Math.round(b + d * 0.05),
        1,
        1,
      ).data;
      return `rgb(${red},${green},${blue})`;
    };
    /*
      Where the page drew pawn `p` on `shown`, as [dx, dy] in pixels from its
      spot: the browser moves a pawn to its own grid of pixels, up to 2 of
      ours away (measured on 6 captures, 2026-12-30), and a thin line of its
      old face stayed there. The place where its drawing fits the picture best.
    */
    const offOf = (p, shown) => {
      const reach = 3;
      const [px, py, pw, ph] = inPixels(p.box).map((v) => Math.round(v));
      const [w, h] = [pw + 2 * reach, ph + 2 * reach];
      const pixelsOf = (draw) => {
        const at = document.createElement("canvas");
        at.width = w;
        at.height = h;
        const on = at.getContext("2d");
        on.imageSmoothingQuality = "high";
        on.translate(reach - px, reach - py);
        draw(on);
        return on.getImageData(0, 0, w, h).data;
      };
      const drawn = pixelsOf((on) => pawn(on, p));
      const page = pixelsOf((on) => on.drawImage(shown, 0, 0));
      const solid = [];
      for (let i = 0; i < drawn.length; i += 4) {
        if (drawn[i + 3] > 250) solid.push(i);
      }
      let best = { off: [0, 0], unlike: Infinity };
      for (let dy = -reach; dy <= reach; dy += 1) {
        for (let dx = -reach; dx <= reach; dx += 1) {
          const shift = 4 * (dy * w + dx);
          let unlike = 0;
          for (const i of solid) {
            for (let k = 0; k < 3; k += 1) {
              unlike += Math.abs(drawn[i + k] - page[i + shift + k]);
            }
          }
          if (unlike < best.unlike) best = { off: [dx, dy], unlike };
        }
      }
      if (best.off.some((v) => Math.abs(v) === reach)) far.add(p.src);
      return best.off;
    };
    // Paint the shapes of `gone`, one pixel wider, in `colour`, inside the
    // box at (a, b), c by d: where the page drew them on `shown`.
    const unpaint = (gone, shown, colour, a, b, c, d) => {
      const shape = document.createElement("canvas");
      shape.width = c;
      shape.height = d;
      const on = shape.getContext("2d");
      on.translate(-a, -b);
      for (const p of gone) {
        const [ox, oy] = offOf(p, shown);
        for (const dx of [-1, 0, 1]) {
          for (const dy of [-1, 0, 1]) pawn(on, p, ox + dx, oy + dy);
        }
      }
      on.globalCompositeOperation = "source-in";
      on.fillStyle = colour;
      on.fillRect(a, b, c, d);
      g.drawImage(shape, a, b);
    };
    if (s.do === "face") {
      const inCell = inPixels(s.cell);
      const [a, b, c, d] = inCell.map((v) => Math.round(v));
      const calm = { src: s.was, box: s.box };
      unpaint([calm], base, colourOf(inCell), a, b, c, d);
      pawn(g, s);
      continue;
    }
    // Whole pixels, so a copied edge stays sharp.
    const [x0, y0] = [Math.floor(x), Math.floor(y)];
    const [x1, y1] = [Math.ceil(x + w), Math.ceil(y + h)];
    const copy = (from, a, b, c, d) =>
      g.drawImage(pictures.get(`board${from}`), a, b, c, d, a, b, c, d);
    if (s.do === "wall") {
      // The wall is the same along its middle: one line across it, from just
      // beside the arrow, drawn along the part that the arrow crossed.
      const [w0, h0] = [x1 - x0, y1 - y0];
      if (s.down) g.drawImage(base, x0, y0 - 2, w0, 1, x0, y0, w0, h0);
      else g.drawImage(base, x0 - 2, y0, 1, h0, x0, y0, w0, h0);
      continue;
    }
    if (s.from !== null) {
      copy(s.from, x0, y0, x1 - x0, y1 - y0);
      continue;
    }
    // No board has this cell empty: its own colour, and its label's corner.
    copy(s.corners, x0, y0, x1 - x0, y1 - y0);
    const colour = colourOf([x, y, w, h]);
    g.fillStyle = colour;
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
    // A label's corner can hold a piece of the pawn that stood there: the
    // tip of an ear, which another face does not cover. Its shape, one pixel
    // wider, gets the cell's colour.
    for (const [cx, cy] of [
      [x0, y0],
      [x1 - cw, y1 - ch],
    ]) {
      copy(s.corners, cx, cy, cw, ch);
      if (s.stood.length > 0) {
        unpaint(s.stood, cells, colour, cx, cy, cw, ch);
      }
    }
  }
  return { png: canvas.toDataURL("image/png").split(",")[1], far: [...far] };
};
