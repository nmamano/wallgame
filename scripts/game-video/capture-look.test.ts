import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { colorHexMap } from "../../frontend/src/lib/player-colors";
import { BOT_COATS } from "../../shared/domain/pawn-styles";
import { drawPawn } from "../pawns/pawn-art";
import {
  CAPTURE_INSIDE,
  CAPTURE_POUNCE,
  catcherOnArrow,
  catcherSides,
  layoutOn,
} from "./capture-look.mjs";
import { CHROME } from "./chrome.mjs";

// Nil, 2026-12-07 (C96): at the capture the cat and mouse do not get
// small, and the cat is drawn on top of the mouse. The page draws two
// pawns on one cell at about half a cell each.
describe("the capture look (Nil, 2026-12-07, C96: keep it)", () => {
  test("neither pawn shrinks to the page's two-on-a-cell size", () => {
    for (const look of [CAPTURE_INSIDE, CAPTURE_POUNCE]) {
      expect(look.cat.w).toBeGreaterThanOrEqual(0.8);
      expect(look.cat.h).toBeGreaterThanOrEqual(0.8);
      expect(look.mouse.w).toBeGreaterThanOrEqual(0.6);
      expect(look.mouse.h).toBeGreaterThanOrEqual(0.6);
      // The catcher is the bigger one: it lands on the caught pawn.
      expect(look.cat.w).toBeGreaterThan(look.mouse.w);
    }
  });
  test("the cat is drawn over the mouse (stage.html)", () => {
    const stage = readFileSync(join(import.meta.dir, "stage.html"), "utf8");
    const fx = stage.slice(stage.indexOf('<div id="captureFx"'));
    const mouse = fx.indexOf('id="capMouse"');
    const cat = fx.indexOf('id="capCat"');
    expect(mouse).toBeGreaterThan(0);
    expect(cat).toBeGreaterThan(mouse);
  });
  test("a catcher lands on the side it comes from, else on the other one", () => {
    const sides = (from: "left" | "right" | null) =>
      catcherSides({ from, walkIn: false });
    expect(sides("left")).toEqual(["left", "right"]);
    expect(sides("right")).toEqual(["right", "left"]);
    expect(sides(null)).toEqual(["right", "left"]);
  });
  test("a pawn that walks into the catcher stops on the side it comes from", () => {
    // The catcher on the far side only: lab-2026-12-19-41's mouse came from
    // the right and ended at the cat's left.
    for (const [from, far] of [
      ["right", "left"],
      ["left", "right"],
    ] as const) {
      expect(catcherSides({ from, walkIn: true })).toEqual([far]);
    }
    expect(catcherSides({ from: null, walkIn: true })).toEqual([
      "right",
      "left",
    ]);
    // On the far side, the mouse's middle is on the near side of the cat's.
    for (const look of [CAPTURE_INSIDE, CAPTURE_POUNCE]) {
      expect(look.mouse.x + look.mouse.w / 2).toBeLessThan(
        look.cat.x + look.cat.w / 2,
      );
    }
  });
  test("the arrow ends sooner only where the pounce's cat stands on its head", () => {
    const way = (...cells: [number, number][]) =>
      cells.map(([x, y]) => ({ x: x / 8, y: y / 8 }));
    expect(catcherOnArrow("left", way([1, 3], [2, 3]))).toBe(true);
    expect(catcherOnArrow("right", way([1, 3], [2, 3]))).toBe(false);
    for (const side of ["left", "right"] as const) {
      expect(catcherOnArrow(side, way([2, 2], [2, 3]))).toBe(true);
      expect(catcherOnArrow(side, way([2, 1], [2, 2], [2, 3]))).toBe(true);
      // A corner just above, and a step from below.
      expect(catcherOnArrow(side, way([1, 2], [2, 2], [2, 3]))).toBe(false);
      expect(catcherOnArrow(side, way([2, 4], [2, 3]))).toBe(false);
    }
  });
  test("a dissolve from the position before the catch lies over it", () => {
    const stage = readFileSync(join(import.meta.dir, "stage.html"), "utf8");
    const prev = stage.indexOf('id="boardPrev"');
    expect(prev).toBeGreaterThan(stage.indexOf('id="capCat"'));
  });
});

/** A spot of a picture, in pixels from the middle cell's top left corner. */
type Spot = [number, number];
interface Picture {
  size: number;
  /** Red, green, blue and alpha of each pixel, row by row. */
  rgba: Uint8Array;
}
type IsPixel = (r: number, g: number, b: number, a: number) => boolean;

/** The spots of a picture's shape, and whether a pixel is one of them. */
const shapeOf = ({ size, rgba }: Picture, is: IsPixel) => {
  const has = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return false;
    const i = 4 * (y * size + x);
    return is(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
  };
  const spots = Array.from(
    { length: size * size },
    (_, i): Spot => [i % size, Math.floor(i / size)],
  ).filter(([x, y]) => has(x, y));
  return { has, spots };
};
const beside = ([x, y]: Spot): Spot[] => [
  [x + 1, y],
  [x - 1, y],
  [x, y + 1],
  [x, y - 1],
];
/** The spots at a shape's edge: the ones nearest to another shape. */
const edgeOf = ({ has, spots }: ReturnType<typeof shapeOf>) =>
  spots.filter((s) => beside(s).some(([x, y]) => !has(x, y)));
const range = (spots: Spot[], axis: 0 | 1) => {
  const at = spots.map((s) => s[axis]).sort((a, b) => a - b);
  return { from: at[0], to: at[at.length - 1] };
};
/** A shape's separate pieces, the highest first. */
const piecesOf = ({ spots }: ReturnType<typeof shapeOf>) => {
  const left = new Map(spots.map((s) => [s.join(), s]));
  const pieces: Spot[][] = [];
  for (const first of spots) {
    if (!left.delete(first.join())) continue;
    const piece = [first];
    // The list grows while it is read.
    for (const spot of piece)
      for (const next of beside(spot))
        if (left.delete(next.join())) piece.push(next);
    pieces.push(piece);
  }
  return pieces.sort((a, b) => range(a, 1).from - range(b, 1).from);
};

/**
 * The X eyes of the caught mouse (Wall Game Director, 2026-12-29): the cat, its
 * tail, whiskers and prop leave both of them whole. Measured on the pictures, so
 * that a new drawing of the site cannot cover an eye with no warning.
 */
describe.skipIf(!existsSync(CHROME))("the pair at a catch in Chromium", () => {
  /** Pixels of a cell here, and in a 1080 px video of an 8x8 board. */
  const CELL = 315;
  const VIDEO_CELL = 105;
  /** The highest that a hat or a crown reaches over INSIDE's cell, in cells. */
  const PROP_OVER = 0.07;
  const drawn: IsPixel = (_r, _g, _b, a) => a > 40;
  const ink: IsPixel = (r, g, b, a) => a > 200 && r + g + b < 160;
  const looks = [undefined, ...BOT_COATS];

  /** The caught mouse and every happy cat, as big as in this layout. */
  const picturesOf = async (layout: typeof CAPTURE_INSIDE) => {
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const page = await browser.newPage();
      const picture = async (svg: string, cells: number): Promise<Picture> => {
        const size = Math.round(cells * CELL);
        const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
        const bytes: string = await page.evaluate(`(async () => {
          const img = new Image();
          img.src = ${JSON.stringify(url)};
          await img.decode();
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = ${size};
          const cx = canvas.getContext("2d");
          cx.drawImage(img, 0, 0, ${size}, ${size});
          const { data } = cx.getImageData(0, 0, ${size}, ${size});
          const file = new FileReader();
          file.readAsDataURL(new Blob([data]));
          await new Promise((done) => (file.onload = done));
          return file.result.split(",")[1];
        })()`);
        return { size, rgba: new Uint8Array(Buffer.from(bytes, "base64")) };
      };
      return {
        mouse: await picture(
          drawPawn({ type: "mouse" }, colorHexMap.blue, "caught"),
          layout.mouse.w,
        ),
        cats: await Promise.all(
          looks.map((coat) =>
            picture(
              drawPawn({ type: "cat", coat }, colorHexMap.red, "happy"),
              layout.cat.w,
            ),
          ),
        ),
      };
    } finally {
      await browser.close();
    }
  };

  for (const [name, layout] of Object.entries({
    CAPTURE_INSIDE,
    CAPTURE_POUNCE,
  }))
    test(`${name}: both X eyes are free, and the cat covers a part of the mouse`, async () => {
      const { mouse, cats } = await picturesOf(layout);
      const body = shapeOf(mouse, drawn);
      const face = piecesOf(shapeOf(mouse, ink));
      // Two eyes, a nose and a mouth: the eyes are the highest, side by side.
      expect(face).toHaveLength(4);
      const eyes = face.slice(0, 2);
      const [a, b] = eyes.map((eye) => range(eye, 1));
      expect(Math.abs(a.from - b.from)).toBeLessThan(3);
      expect(Math.abs(a.to - b.to)).toBeLessThan(3);

      for (const [n, picture] of cats.entries()) {
        const cat = shapeOf(picture, drawn);
        const catEdge = edgeOf(cat);
        const coat = looks[n];
        for (const side of ["left", "right"] as const) {
          const boxes = layoutOn(layout, side, { x: 0, y: 0, size: CELL });
          // From a spot of the mouse's picture to the same one of the cat's.
          const dx = Math.round(boxes.mouse.x - boxes.cat.x);
          const dy = Math.round(boxes.mouse.y - boxes.cat.y);
          const under = ([x, y]: Spot) => cat.has(x + dx, y + dy);
          const gap = Math.min(
            ...eyes.map((eye) => {
              if (eye.some(under)) return 0;
              const spots = new Set(eye.map((s) => s.join()));
              const edge = eye.filter((s) =>
                beside(s).some((t) => !spots.has(t.join())),
              );
              return Math.sqrt(
                catEdge.reduce(
                  (least, [p, q]) =>
                    edge.reduce(
                      (now, [x, y]) =>
                        Math.min(now, (x + dx - p) ** 2 + (y + dy - q) ** 2),
                      least,
                    ),
                  Infinity,
                ),
              );
            }),
          );
          const covered = body.spots.filter(under).length / body.spots.length;
          const who = `${coat ?? "plain"} cat on the ${side}`;
          const pixels = (gap / CELL) * VIDEO_CELL;
          expect([who, "gap", pixels >= 3]).toEqual([who, "gap", true]);
          expect([who, "covers", covered > 0.1]).toEqual([who, "covers", true]);
          if (layout !== CAPTURE_INSIDE) continue;
          const xs = [
            [boxes.cat, range(cat.spots, 0)] as const,
            [boxes.mouse, range(body.spots, 0)] as const,
          ].flatMap(([box, r]) => [box.x + r.from, box.x + r.to]);
          const top = (boxes.cat.y + range(cat.spots, 1).from) / CELL;
          const over = coat === "easy" || coat === "superhuman" ? PROP_OVER : 0;
          const inCell =
            Math.min(...xs) >= 0 &&
            Math.max(...xs) <= CELL &&
            boxes.mouse.y + range(body.spots, 1).to <= CELL &&
            top >= -over - 0.005;
          expect([who, "in its cell", inCell]).toEqual([
            who,
            "in its cell",
            true,
          ]);
        }
      }
    }, 60000);
});
