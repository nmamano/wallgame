import { describe, expect, test } from "bun:test";
import { cardColor, filterKey, seatsByColor } from "./seat-card-color.mjs";

// The two filters as Chrome's computed style wrote them in the
// lab-2026-12-06-15 capture (2026-12-06).
const RED =
  "invert(0.27) sepia(0.51) saturate(28.78) hue-rotate(346deg) brightness(1.04) contrast(0.97)";
const BLUE =
  "invert(0.39) sepia(0.57) saturate(18.15) hue-rotate(195deg) brightness(0.96) contrast(1.06)";
const card = (filter: string) => ({
  layers: [
    { src: "x/backing.png", filter: "none" },
    { src: "x/pawns/cat.svg", filter },
  ],
});

describe("seat cards by seat colour (batch 202)", () => {
  test("the site's percent form and Chrome's fraction form give one key", () => {
    expect(filterKey("invert(27%) hue-rotate(346deg)")).toBe(
      filterKey("invert(0.27) hue-rotate(346deg)"),
    );
  });
  test("a number with an exponent is read whole (VR1 review 202 nit)", () => {
    expect(filterKey("invert(2.7e-1)")).toBe(filterKey("invert(27%)"));
  });
  test("a card's colour comes from its pawn layer", () => {
    expect(cardColor(card(RED))).toBe("red");
    expect(cardColor(card(BLUE))).toBe("blue");
    expect(cardColor(card("none"))).toBeNull();
  });
  test("two cards with one name and skin match their seats by colour", () => {
    expect(
      seatsByColor([card(BLUE), card(RED)], { 1: "red", 2: "blue" }),
    ).toEqual({ top: 2, bottom: 1 });
    expect(
      seatsByColor([card(RED), card(BLUE)], { 1: "red", 2: "blue" }),
    ).toEqual({ top: 1, bottom: 2 });
  });
  test("an uncertain match gives null, so the next rule decides", () => {
    // Cards in colours no seat was forced to (a capture made without them).
    expect(
      seatsByColor([card(RED), card(BLUE)], { 1: "green", 2: "blue" }),
    ).toBeNull();
    // Both cards one colour.
    expect(
      seatsByColor([card(RED), card(RED)], { 1: "red", 2: "blue" }),
    ).toBeNull();
    // Both seats one colour.
    expect(
      seatsByColor([card(RED), card(BLUE)], { 1: "red", 2: "red" }),
    ).toBeNull();
  });
});
