/**
 * What happens when a game has ended: rate it, store it, and only then tell
 * the people at the board.
 *
 * The order is a real guarantee. Puzzle completion (S-G3) is DERIVED from the
 * stored game, so a client that hears "finished" and at once asks "what have I
 * solved?" must not be faster than the write - otherwise a genuine solve is
 * missing until some later refetch.
 *
 * But the database must NOT keep the end from the players: the game is over,
 * and a player who is not told looks at a board that seems to run (task
 * 569eb9f2). So each write is tried whatever happened to the other one, and
 * `tell` always runs, at the latest after SAVE_WAIT_MS. The limit is needed
 * because a lost database does not always fail: while it starts, or accepts a
 * connection and gives no answer, the driver tries again without end, and
 * between two tries it waits up to 20 s.
 *
 * A write that failed is tried again by session-maintenance.ts before the
 * session leaves memory. Neither write can count twice, also not when a late
 * one is still under way: the rating claims its row in rating_events, and the
 * game its row in games.
 */
export type SaveStep = "ratings" | "persistence";

/** Far above a healthy save, which takes milliseconds. */
export const SAVE_WAIT_MS = 5_000;

/** Returns true only when both writes are done before `tell`. */
export const saveThenTell = async (args: {
  rate: () => Promise<unknown>;
  persist: () => Promise<void>;
  onError: (step: SaveStep, error: unknown) => void;
  /** The limit is over and `step` has no answer yet. It goes on. */
  onLate: (step: SaveStep) => void;
  tell: () => void;
}): Promise<boolean> => {
  let step: SaveStep = "ratings";
  const save = async (): Promise<boolean> => {
    let isSaved = true;
    try {
      await args.rate();
    } catch (error) {
      isSaved = false;
      args.onError("ratings", error);
    }
    step = "persistence";
    try {
      await args.persist();
    } catch (error) {
      isSaved = false;
      args.onError("persistence", error);
    }
    return isSaved;
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), SAVE_WAIT_MS);
  });
  const answer = await Promise.race([save(), limit]);
  if (answer === "late") args.onLate(step);
  clearTimeout(timer);
  args.tell();
  return answer === true;
};
