import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { colorHexMap } from "../../frontend/src/lib/player-colors";
import { drawPawn } from "../pawns/pawn-art";
import { CHROME } from "./chrome.mjs";
import { loadPictures, paintBoard } from "./turn-boards.mjs";

const urlOf = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/**
 * The page draws a pawn up to 2 px away from the spot it reports, and a thin
 * line of the calm mouse stayed over the ears of the scared one (Video Reviewer
 * 1, 2026-12-30, 5Y3J5oTl on h7).
 */
describe.skipIf(!existsSync(CHROME))("a face over the page's pawn", () => {
  const BOARD = 300;
  const CELL = { x: 60, y: 60, size: 150 };
  const PAWN = 126;
  /** A label's letter: this near to the mouse's body on its right. */
  const LABEL = { x: 189, y: 180, w: 8, h: 14 };

  for (const [dx, dy] of [
    [0, 0],
    [2, -2],
    [-2, 1],
    [0, 2],
    [3, 0],
  ])
    test(`leaves nothing of a pawn drawn ${dx}, ${dy} px off, and the label whole`, async () => {
      const browser = await chromium.launch({ executablePath: CHROME });
      try {
        const page = await browser.newPage();
        const spot = CELL.x + (CELL.size - PAWN) / 2;
        const calm = urlOf(drawPawn({ type: "mouse" }, colorHexMap.blue));
        const scared = urlOf(
          drawPawn({ type: "mouse" }, colorHexMap.blue, "scared"),
        );
        // Three boards: with the calm mouse, with nothing, and with the scared
        // mouse alone at its spot.
        const boards: string[] = await page.evaluate(`(async () => {
          const load = async (url) => {
            const img = new Image();
            img.src = url;
            await img.decode();
            return img;
          };
          const [calm, scared] = await Promise.all(
            ${JSON.stringify([calm, scared])}.map(load),
          );
          const board = (draw) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = ${BOARD};
            const g = canvas.getContext("2d");
            g.imageSmoothingQuality = "high";
            g.fillStyle = "rgb(20,28,56)";
            g.fillRect(0, 0, ${BOARD}, ${BOARD});
            g.fillStyle = "rgb(36,44,71)";
            g.fillRect(${CELL.x}, ${CELL.y}, ${CELL.size}, ${CELL.size});
            draw(g);
            g.fillStyle = "rgb(230,232,240)";
            g.fillRect(${LABEL.x}, ${LABEL.y}, ${LABEL.w}, ${LABEL.h});
            return canvas.toDataURL("image/png");
          };
          return [
            board((g) => g.drawImage(calm, ${spot + dx}, ${spot + dy}, ${PAWN}, ${PAWN})),
            board((g) => g.drawImage(scared, ${spot}, ${spot}, ${PAWN}, ${PAWN})),
          ];
        })()`);
        await page.evaluate(loadPictures, {
          board0: boards[0],
          want: boards[1],
          calm,
          scared,
        });
        const share = (v: number) => v / BOARD;
        const paint = paintBoard as (
          board: object,
        ) => Promise<{ png: string; far: string[] }>;
        const { png, far } = await page.evaluate(paint, {
          board: 0,
          steps: [
            {
              do: "face",
              was: "calm",
              src: "scared",
              box: [spot, spot, PAWN, PAWN].map(share),
              cell: [CELL.x, CELL.y, CELL.size, CELL.size].map(share),
            },
          ],
        });
        const off = await page.evaluate(`(async () => {
          const img = new Image();
          img.src = "data:image/png;base64,${png}";
          await img.decode();
          const [got, want] = [img, window.__pictures.get("want")].map((p) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = ${BOARD};
            const g = canvas.getContext("2d");
            g.drawImage(p, 0, 0);
            return g.getImageData(0, 0, ${BOARD}, ${BOARD}).data;
          });
          return got.filter((v, i) => Math.abs(v - want[i]) > 6).length;
        })()`);
        expect(off).toBe(0);
        // On the edge of the search: the renderer says so.
        expect(far).toEqual(dx === 3 ? ["calm"] : []);
      } finally {
        await browser.close();
      }
    });
});
