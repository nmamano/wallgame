import { describe, expect, test } from "bun:test";
import { narratorNotes } from "./narrators.mjs";

describe("one narrator for every new video (Nil, 2026-12-27)", () => {
  const narration = [{ ply: 1, text: "two walls." }];

  test("another voice warns, also af_heart, which has no name in the list", () => {
    expect(narratorNotes({ narration, narrator: "zoey" })).toEqual([
      "WARNING: the narrator is zoey: every new video has sulafat (Nil, 2026-12-27)",
    ]);
    expect(narratorNotes({ narration })[0]).toContain("af_heart");
  });

  test("sulafat, and a list with no narration, do not", () => {
    expect(narratorNotes({ narration, narrator: "sulafat" })).toEqual([]);
    expect(narratorNotes({})).toEqual([]);
  });
});
