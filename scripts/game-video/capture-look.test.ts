import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CAPTURE_INSIDE, CAPTURE_POUNCE } from "./capture-look.mjs";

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
  test("a replay ending dissolves to it: the old position lies over it", () => {
    const stage = readFileSync(join(import.meta.dir, "stage.html"), "utf8");
    const prev = stage.indexOf('id="boardPrev"');
    expect(prev).toBeGreaterThan(stage.indexOf('id="capCat"'));
  });
});
