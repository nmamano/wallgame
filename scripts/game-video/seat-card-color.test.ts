import { describe, expect, test } from "bun:test";
import { seatsByColor } from "./seat-card-color.mjs";

const RED = { color: "red" };
const BLUE = { color: "blue" };

describe("seat cards by seat colour (batch 202)", () => {
  test("two cards with one name and look match their seats by colour", () => {
    expect(seatsByColor([BLUE, RED], { 1: "red", 2: "blue" })).toEqual({
      top: 2,
      bottom: 1,
    });
    expect(seatsByColor([RED, BLUE], { 1: "red", 2: "blue" })).toEqual({
      top: 1,
      bottom: 2,
    });
  });
  test("an uncertain match gives null, so the next rule decides", () => {
    // Cards in colours no seat was forced to (a capture made without them).
    expect(seatsByColor([RED, BLUE], { 1: "green", 2: "blue" })).toBeNull();
    // A card whose image is no pawn of the site.
    expect(
      seatsByColor([{ color: undefined }, BLUE], { 1: "red", 2: "blue" }),
    ).toBeNull();
    // Both cards one colour.
    expect(seatsByColor([RED, RED], { 1: "red", 2: "blue" })).toBeNull();
    // Both seats one colour.
    expect(seatsByColor([RED, BLUE], { 1: "red", 2: "red" })).toBeNull();
  });
});
