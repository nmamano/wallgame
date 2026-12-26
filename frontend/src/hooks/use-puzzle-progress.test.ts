import { describe, expect, it } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import {
  invalidatePuzzleProgress,
  puzzleProgressQueryOptions,
} from "./use-puzzle-progress";
import { PUZZLE_PROGRESS_QUERY_KEY } from "@/lib/api";
import type { PuzzleProgressResponse } from "../../../shared/contracts/puzzles";

/**
 * Freshness of the solved markers (S-G3).
 *
 * A generated puzzle's completion is derived server-side from the persisted
 * game, and the server persists that game AFTER broadcasting the finished
 * state. So the client may not mark a solve itself, and may not assume an
 * immediate refetch would see it. What it does instead is drop the cached
 * answer on a win and re-read when the page that shows it mounts. Both halves
 * are load-bearing; these pin them.
 */

describe("puzzle progress freshness", () => {
  it("re-reads on mount rather than trusting the cache", () => {
    expect(puzzleProgressQueryOptions(true).staleTime).toBe(0);
    expect(puzzleProgressQueryOptions(true).refetchOnMount).toBe("always");
  });

  it("invalidates the cached progress a win may have changed", () => {
    const queryClient = new QueryClient();
    const keys = [true, false].map(
      (isLoggedIn) => puzzleProgressQueryOptions(isLoggedIn).queryKey,
    );
    const stale = () =>
      keys.map((key) => queryClient.getQueryState(key)?.isInvalidated);
    for (const key of keys) {
      queryClient.setQueryData(key, {
        verifiedSolvedSavedPuzzleIds: [],
        assertedCompletedSavedPuzzleIds: [],
      });
    }
    expect(stale()).toEqual([false, false]);

    invalidatePuzzleProgress(queryClient);

    expect(stale()).toEqual([true, true]);
  });

  it("keeps an account's marks apart from those of a guest", () => {
    const [account, guest] = [true, false].map(
      (isLoggedIn) => puzzleProgressQueryOptions(isLoggedIn).queryKey,
    );
    expect(account).not.toEqual(guest);
    // Both start with the key that the API module exposes for invalidation.
    expect(account[0]).toBe(PUZZLE_PROGRESS_QUERY_KEY[0]);
    expect(guest[0]).toBe(PUZZLE_PROGRESS_QUERY_KEY[0]);
  });

  it("carries campaign completion in the unified payload (S-FOLD)", () => {
    // Campaign markers ride in THIS query since S-FOLD retired the separate
    // CAMPAIGN_PROGRESS_QUERY_KEY - the /puzzles campaign section reads
    // `completedCampaignLevelIds` out of the unified response. The typed
    // literal is the assertion: rename or drop the field server-side and this
    // stops compiling. (Runtime coverage of the real re-read lives in
    // scripts/browser-harness/drive-campaign-progress.ts.)
    const payload: PuzzleProgressResponse = {
      verifiedSolvedSavedPuzzleIds: [],
      assertedCompletedSavedPuzzleIds: [],
      completedCampaignLevelIds: ["1"],
    };
    expect(payload.completedCampaignLevelIds).toEqual(["1"]);
  });
});
