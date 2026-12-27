/**
 * The pick marks of a candidate (semantics/sentences.ts pickMarks): the
 * known pick rules a game fails before any script work, and the C87 puzzle
 * plies that pass. The Game Semantics Worker's daily ranking writes them
 * into <dir>/rank-<YYYY-MM-DD>/<game>.semantics.json ("marks", with the
 * report line in `line`); `facts` and `pick` print them, so the Director
 * sees an OUT before any script (Wall Game PM, 2026-12-04).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The Game Semantics Worker's folder on this box (local only, never pushed). */
export const SEMANTICS_DIR = join(homedir(), "nil/wallgame-semantics");

/**
 * The marks line of `gameId` from the newest daily ranking that scanned it,
 * with that ranking's date; null when no ranking has it.
 * @param {string} gameId
 * @param {string} [dir]
 * @returns {{ line: string, day: string, out: boolean } | null}
 */
export const pickMarksOf = (gameId, dir = SEMANTICS_DIR) => {
  if (!existsSync(dir)) return null;
  const days = readdirSync(dir)
    .filter((d) => /^rank-\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
    .reverse();
  for (const d of days) {
    const file = join(dir, d, `${gameId}.semantics.json`);
    if (!existsSync(file)) continue;
    let marks;
    try {
      marks = JSON.parse(readFileSync(file, "utf8")).marks;
    } catch {
      // A file cut off mid-write: skip it, so one bad file does not stop
      // facts for every candidate (VR1 N1).
      continue;
    }
    if (!marks?.line) continue;
    return {
      line: marks.line,
      day: d.slice("rank-".length),
      // The scan writes `out` (sentences.ts marksOut: the C83 (2) end, a free
      // win ignored, C100, and a walk-in with no held trap or a gift at the
      // end, C28). A file from before 2026-12-13 has no `out`:
      // the same two rules from its fields. Walk-aways and two humans are information.
      out:
        marks.out ??
        ((marks.winnerHuhAtEnd?.length ?? 0) > 0 ||
          (marks.freeWins?.length ?? 0) > 0 ||
          (marks.ending?.kind === "walk-in" && marks.ending.heldTrap !== true)),
    };
  }
  return null;
};

/**
 * The line `facts` and `pick` print for a candidate.
 * @param {string} gameId
 * @param {string} [dir]
 */
export const pickMarksLine = (gameId, dir = SEMANTICS_DIR) => {
  const m = pickMarksOf(gameId, dir);
  return m === null
    ? "Pick marks: not known (no daily ranking scanned this game)"
    : `${m.line} [ranking of ${m.day}]`;
};
