/**
 * The lab generator's pairing spec (board task 6ce83035; per-pairing board
 * size, Wall Game PM 2026-12-10): botA:botB:games[:random][:WxH].
 */
import { describe, expect, it } from "bun:test";
import { parsePairings } from "../../scripts/lab-games/generate-lab-day";

const EIGHT = { width: 8, height: 8 };

describe("parsePairings", () => {
  it("gives a pairing with no size the default board", () => {
    expect(parsePairings("dw-easy:dw-easy:2", EIGHT)).toEqual([
      {
        a: "dw-easy",
        b: "dw-easy",
        games: 2,
        randomStart: false,
        width: 8,
        height: 8,
      },
    ]);
  });

  it("reads random and a size in either order", () => {
    for (const spec of ["a:b:3:random:6x5", "a:b:3:6x5:random"]) {
      expect(parsePairings(spec, EIGHT)).toEqual([
        { a: "a", b: "b", games: 3, randomStart: true, width: 6, height: 5 },
      ]);
    }
  });

  it("reads the daily mix: each pairing keeps its own size", () => {
    const pairings = parsePairings(
      "dw-easy:dw-easy:10:6x6,dw-easy:dw-easy:10:random," +
        "dw-transformer:dw-transformer:2:random,dw-transformer:dw-easy:2",
      EIGHT,
    );
    expect(
      pairings.map((p) => [p.games, p.randomStart, p.width, p.height]),
    ).toEqual([
      [10, false, 6, 6],
      [10, true, 8, 8],
      [2, true, 8, 8],
      [2, false, 8, 8],
    ]);
  });

  it("refuses an unknown or repeated modifier", () => {
    for (const spec of [
      "a:b:2:randm",
      "a:b:2:6x6:7x7",
      "a:b:2:random:random",
      "a:b:2:0x6",
      "a:b:2:6x",
      "a:b:2:",
    ]) {
      expect(() => parsePairings(spec, EIGHT)).toThrow(/bad pairing modifier/);
    }
  });

  it("refuses a pairing without two bots and a game count", () => {
    for (const spec of ["a:b", "a::2", "a:b:0", "a:b:x"]) {
      expect(() => parsePairings(spec, EIGHT)).toThrow(/bad pairing "/);
    }
  });
});
