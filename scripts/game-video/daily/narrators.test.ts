import { describe, expect, test } from "bun:test";
import { narratorRepeatNotes } from "./narrators.mjs";

const item = (id: string, finishedAt: string, voice: string | null) => ({
  id,
  state: "approved",
  render: { finishedAt, video: "v.mp4", narration: voice && { voice } },
});
const items = [
  item("v-1", "2026-12-20T00:00:00Z", "af_heart"),
  item("v-3", "2026-12-22T00:00:00Z", null),
  item("v-2", "2026-12-21T00:00:00Z", "zoey"),
];
const list = (narrator?: string) => ({
  narration: [{ ply: 1, text: "two walls." }],
  ...(narrator ? { narrator } : {}),
});

describe("the narrator varies from video to video (C108)", () => {
  test("the voice of the last narrated video warns", () => {
    expect(narratorRepeatNotes(list("zoey"), items, "v-9")).toEqual([
      "WARNING: the narrator zoey also speaks in the last narrated video (v-2): take the next voice (C108)",
    ]);
  });

  test("another voice, a list with no narration, or its own old render: no warning", () => {
    expect(narratorRepeatNotes(list("juniper"), items, "v-9")).toEqual([]);
    expect(narratorRepeatNotes(list(), items, "v-9")).toEqual([]);
    expect(narratorRepeatNotes({}, items, "v-9")).toEqual([]);
    expect(narratorRepeatNotes(list("zoey"), items, "v-2")).toEqual([]);
    expect(narratorRepeatNotes(list("zoey"), [], "v-9")).toEqual([]);
  });

  test("no narrator is af_heart, a voice as the others", () => {
    expect(narratorRepeatNotes(list(), items, "v-2")).toHaveLength(1);
  });
});
