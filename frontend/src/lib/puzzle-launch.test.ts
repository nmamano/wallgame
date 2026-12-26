import { afterEach, describe, expect, it } from "bun:test";
import { BOTS_DOWN_MESSAGE } from "./bots-availability";
import { findPuzzleBot } from "./puzzle-launch";
import { startWhenOpen } from "./start-when-open";
import { NEW_GAMES_PAUSED_CODE } from "../../../shared/contracts/games";

const BOT = { id: "official:bot", isAnalysisBot: true, placement: "puzzle" };
const answer =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status });

/** What GET /api/bots says in each phase of a deploy. */
const PAUSED = answer({ error: "x", code: NEW_GAMES_PAUSED_CODE }, 503);
const STARTING = answer({
  bots: [],
  officialBots: "online",
  botsAreStarting: true,
});
const AWAY = answer({ bots: [], officialBots: "away", botsAreStarting: false });
const BACK = answer({
  bots: [BOT],
  officialBots: "online",
  botsAreStarting: false,
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** The bot that a waiting page finds when each try meets the next phase. */
const findThrough = async (...phases: (() => Response)[]) => {
  globalThis.fetch = (() =>
    Promise.resolve((phases.shift() ?? BACK)())) as unknown as typeof fetch;
  const bot = await startWhenOpen(
    () => findPuzzleBot({ variant: "standard", boardWidth: 6, boardHeight: 6 }),
    {
      signal: new AbortController().signal,
      onWaiting: () => undefined,
      onStopped: () => Promise.reject(new Error("waited too long")),
    },
    {
      now: () => 0,
      random: () => 0,
      sleep: () => Promise.resolve(),
      visible: () => Promise.resolve(),
    },
  );
  return bot.id;
};

describe("findPuzzleBot in the wait for a pause", () => {
  it("goes on while the bots are starting or away, once the wait has begun", async () => {
    expect(await findThrough(PAUSED, STARTING, AWAY, BACK)).toBe(BOT.id);
    expect(await findThrough(STARTING, AWAY, BACK)).toBe(BOT.id);
  });

  it("tells the player at once when the bots are away without a pause", async () => {
    const refusal = await findThrough(AWAY, BACK).catch(
      (cause: Error) => cause.message,
    );
    expect(refusal).toBe(BOTS_DOWN_MESSAGE);
  });
});
