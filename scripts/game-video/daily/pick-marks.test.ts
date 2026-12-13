import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testTmp } from "../test-tmp";
import { pickMarksLine, pickMarksOf } from "./pick-marks.mjs";

const TEST_TMP = testTmp();

const day = (dir: string, d: string, gameId: string, marks: object) => {
  mkdirSync(join(dir, `rank-${d}`), { recursive: true });
  writeFileSync(
    join(dir, `rank-${d}`, `${gameId}.semantics.json`),
    JSON.stringify({ facts: {}, labels: {}, marks }),
  );
};

describe("pick marks in crew.mjs facts and pick (Wall Game PM, 2026-12-04)", () => {
  test("the newest ranking that scanned the game gives the line, and OUT", () => {
    const dir = TEST_TMP.dir("marks-");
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

  test("C100: a free win ignored is OUT, from the scan's out or, in an older file, from freeWins", () => {
    const dir = TEST_TMP.dir("marks-");
    day(dir, "2026-12-13", "yZ87-hUg", {
      winnerHuhAtEnd: [],
      freeWins: [9, 11],
      out: true,
      line: "Pick marks: OUT: a free win ignored at 9, 11 (C100); puzzle: none passes (C87)",
    });
    day(dir, "2026-11-28", "mQNu6AvL", {
      winnerHuhAtEnd: [],
      freeWins: [13],
      line: "Pick marks: no rule fails; a free win ignored at 13 (C90); puzzle: none passes (C87)",
    });
    expect(pickMarksOf("yZ87-hUg", dir)?.out).toBe(true);
    expect(pickMarksOf("mQNu6AvL", dir)?.out).toBe(true);
  });

  test("a game no ranking scanned says not known, never no rule fails", () => {
    const dir = TEST_TMP.dir("marks-");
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
    const dir = TEST_TMP.dir("marks-");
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
