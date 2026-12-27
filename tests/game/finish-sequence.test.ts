import { describe, expect, it } from "bun:test";
import { saveThenTell } from "../../server/games/finish-sequence";

/** Runs the sequence and notes each step and failure as it happens, and its answer. */
const run = async (failing: ("rate" | "persist")[]): Promise<string[]> => {
  const order: string[] = [];
  const step = (name: "rate" | "persist") => async (): Promise<void> => {
    // Resolve on a later tick, so a step that is not awaited would be caught.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (failing.includes(name)) throw new Error(`no ${name}`);
    order.push(name);
  };
  const isSaved = await saveThenTell({
    rate: step("rate"),
    persist: step("persist"),
    onError: (which, error) =>
      order.push(`${which}: ${(error as Error).message}`),
    onLate: (which) => order.push(`${which}: late`),
    tell: () => order.push("tell"),
  });
  order.push(isSaved ? "saved" : "not saved");
  return order;
};

describe("finishing a game durably", () => {
  // Puzzle completion (S-G3) is derived from the stored game, so nobody may
  // learn that a game is over before the row that proves it exists.
  it("saves before it tells", async () => {
    expect(await run([])).toEqual(["rate", "persist", "tell", "saved"]);
  });

  it("stores the game and tells when the rating fails", async () => {
    expect(await run(["rate"])).toEqual([
      "ratings: no rate",
      "persist",
      "tell",
      "not saved",
    ]);
  });

  it("tells when the game cannot be stored", async () => {
    expect(await run(["persist"])).toEqual([
      "rate",
      "persistence: no persist",
      "tell",
      "not saved",
    ]);
  });

  it("tells when nothing can be saved, and reports each failure once", async () => {
    expect(await run(["rate", "persist"])).toEqual([
      "ratings: no rate",
      "persistence: no persist",
      "tell",
      "not saved",
    ]);
  });
});
