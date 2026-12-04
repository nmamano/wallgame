import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pickMarksLine, pickMarksOf } from "./pick-marks.mjs";

const day = (dir: string, d: string, gameId: string, marks: object) => {
  mkdirSync(join(dir, `rank-${d}`), { recursive: true });
  writeFileSync(
    join(dir, `rank-${d}`, `${gameId}.semantics.json`),
    JSON.stringify({ facts: {}, labels: {}, marks }),
  );
};

describe("pick marks in crew.mjs facts and pick (Wall Game PM, 2026-12-04)", () => {
  test("the newest ranking that scanned the game gives the line, and OUT", () => {
    const dir = mkdtempSync(join(tmpdir(), "marks-"));
    day(dir, "2026-11-29", "Dm_9w-6c", {
      winnerHuhAtEnd: [],
      twoHumans: false,
      puzzles: null,
      line: "Pick marks: no rule fails; puzzle: not searched (--forced)",
    });
    day(dir, "2026-11-30", "Dm_9w-6c", {
      winnerHuhAtEnd: [29],
      twoHumans: false,
      puzzles: [],
      line: "Pick marks: OUT: the winner's shown huh at 29, near the end (C83); puzzle: none passes (C87)",
    });
    expect(pickMarksOf("Dm_9w-6c", dir)).toEqual({
      line: "Pick marks: OUT: the winner's shown huh at 29, near the end (C83); puzzle: none passes (C87)",
      day: "2026-11-30",
      out: true,
    });
    expect(pickMarksLine("Dm_9w-6c", dir)).toEndWith("[ranking of 2026-11-30]");
  });

  test("a game no ranking scanned says not known, never no rule fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "marks-"));
    day(dir, "2026-12-01", "other123", {
      winnerHuhAtEnd: [],
      twoHumans: false,
      puzzles: [],
      line: "Pick marks: no rule fails; puzzle: none passes (C87)",
    });
    expect(pickMarksOf("3itYGlon", dir)).toBeNull();
    expect(pickMarksLine("3itYGlon", dir)).toBe(
      "Pick marks: not known (no daily ranking scanned this game)",
    );
    expect(pickMarksOf("x", join(dir, "missing"))).toBeNull();
  });

  test("a file cut off mid-write is skipped, not a crash (VR1 N1)", () => {
    const dir = mkdtempSync(join(tmpdir(), "marks-"));
    day(dir, "2026-12-01", "3itYGlon", {
      winnerHuhAtEnd: [],
      twoHumans: false,
      puzzles: [23],
      line: "Pick marks: no rule fails; puzzle: ply 23 passes (C87)",
    });
    mkdirSync(join(dir, "rank-2026-12-02"), { recursive: true });
    writeFileSync(
      join(dir, "rank-2026-12-02", "3itYGlon.semantics.json"),
      '{"facts": {"game"',
    );
    expect(pickMarksOf("3itYGlon", dir)?.day).toBe("2026-12-01");
  });
});
