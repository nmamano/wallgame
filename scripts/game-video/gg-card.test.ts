import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { CHROME } from "./chrome.mjs";

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * The GG card and the bar's ring (stage.html). The card's corner cut the ring
 * on lYmH2P5L's a7, and the card did not move: only the centre of the ringed
 * cell was tested (Wall Game Director, 2026-12-29).
 */
describe.skipIf(!existsSync(CHROME))("the GG card in Chromium", () => {
  test("a ring that its corner cuts makes it move off; one beside it does not", async () => {
    const browser = await chromium.launch({ executablePath: CHROME });
    try {
      const page = await browser.newPage({
        viewport: { width: 1080, height: 1920 },
      });
      await page.goto(pathToFileURL(join(import.meta.dir, "stage.html")).href);
      const e = JSON.stringify({
        winner: { portrait: "", name: "Bot", hex: "#dc2626" },
        how: "wins by resignation",
      });
      const run = async (code: string) => {
        const value: unknown = await page.evaluate(`(() => { ${code} })()`);
        return value;
      };
      const covers = (box: Box) =>
        run(`return window.__ggCardCovers(${e}, ${JSON.stringify(box)});`);
      await run(`
        document.getElementById("root").classList.add("wallz");
        document.getElementById("play").classList.remove("hidden");
        document.documentElement.style.setProperty("--board", "1040px");`);
      // The card as it rests: in the middle of the board, by its own words.
      await covers({ x0: 0, y0: 0, x1: 0, y1: 0 });
      const card = (await run(`
        const wrap = document.getElementById("boardWrap").getBoundingClientRect();
        const el = document.getElementById("ggCard");
        el.classList.remove("hidden");
        el.style.transform = "translate(-50%, -50%)";
        const r = el.getBoundingClientRect();
        el.classList.add("hidden");
        return {
          x0: (r.left - wrap.left) / wrap.width,
          y0: (r.top - wrap.top) / wrap.width,
          x1: (r.right - wrap.left) / wrap.width,
          y1: (r.bottom - wrap.top) / wrap.width,
        };`)) as Box;
      expect(card.x1 - card.x0).toBeGreaterThan(0.3);
      expect(card.y0).toBeGreaterThan(0.05);
      // A ring's box round a centre that is off the card's top left corner.
      const ring = (dx: number, dy: number): Box => ({
        x0: card.x0 + dx - 0.07,
        y0: card.y0 + dy - 0.07,
        x1: card.x0 + dx + 0.07,
        y1: card.y0 + dy + 0.07,
      });
      expect(await covers(ring(0.1, 0.1))).toBe(true);
      const cut = ring(-0.03, -0.03);
      expect(await covers(cut)).toBe(true);
      expect(await covers(ring(-0.08, 0))).toBe(false);
      expect(await covers(ring(0, -0.08))).toBe(false);
      const fit = (await run(
        `return window.__ggCardFit(${e}, ${JSON.stringify(cut)});`,
      )) as { dx: number; dy: number; scale: number };
      // Where it goes, no part of it is on the ring.
      const half = {
        x: ((card.x1 - card.x0) / 2) * fit.scale,
        y: ((card.y1 - card.y0) / 2) * fit.scale,
      };
      const middle = {
        x: (card.x0 + card.x1) / 2 + fit.dx,
        y: (card.y0 + card.y1) / 2 + fit.dy,
      };
      expect(
        middle.x - half.x >= cut.x1 ||
          middle.x + half.x <= cut.x0 ||
          middle.y - half.y >= cut.y1 ||
          middle.y + half.y <= cut.y0,
      ).toBe(true);
    } finally {
      await browser.close();
    }
  }, 20_000);
});
