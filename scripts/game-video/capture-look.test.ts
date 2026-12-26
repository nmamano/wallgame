import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CAPTURE_INSIDE,
  CAPTURE_POUNCE,
  catcherSides,
} from "./capture-look.mjs";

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
  test("a dissolve from the position before the catch lies over it", () => {
    const stage = readFileSync(join(import.meta.dir, "stage.html"), "utf8");
    const prev = stage.indexOf('id="boardPrev"');
    expect(prev).toBeGreaterThan(stage.indexOf('id="capCat"'));
  });
});
