import { describe, expect, test } from "bun:test";
import { lintReport } from "./lint.mjs";

const rec = (gameId: string) => ({
  state: "done",
  gameId,
  capture: "live",
  errors: [],
  warnings: [],
  skipped: null,
  lint: { faults: [], notes: [], counts: null },
});

describe("the lint report's view line (batch 202)", () => {
  test("a site game's live capture is one view, counted", () => {
    expect(lintReport(rec("3itYGlon")).join("\n")).toContain(
      "the 4090 captured the game live (one view, counted)",
    );
  });
  test("a lab game's capture reads its file: no view", () => {
    const out = lintReport(rec("lab-2026-12-06-15")).join("\n");
    expect(out).toContain("captured the lab game from its file (no view)");
    expect(out).not.toContain("one view");
  });
});
