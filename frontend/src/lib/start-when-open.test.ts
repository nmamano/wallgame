import { describe, expect, it } from "bun:test";
import { ApiError } from "./api-error";
import { UpdateNeededError } from "./app-update";
import {
  GIVE_UP_MS,
  RETRY_MS,
  RETRY_SPREAD_MS,
  startWhenOpen,
} from "./start-when-open";
import { NEW_GAMES_PAUSED_CODE } from "../../../shared/contracts/games";

const PAUSED = new ApiError("Paused, in any words", 503, NEW_GAMES_PAUSED_CODE);
const NO_BOT = new ApiError("Bot not found or not connected", 404);

/** `answers`: what the server does at each try, the last one again and again. */
const run = (answers: (Error | string)[]) => {
  let now = 0;
  let isVisible = () => Promise.resolve();
  const tries: number[] = [];
  const said: string[] = [];
  const controller = new AbortController();
  const setup = {
    hideUntil: (shown: Promise<void>) => (isVisible = () => shown),
    onStopped: (): Promise<void> =>
      Promise.reject(new Error("nobody tries again")),
    onTry: (): void => undefined,
  };
  const begin = () =>
    startWhenOpen(
      () => {
        tries.push(now);
        setup.onTry();
        const answer = answers[Math.min(tries.length, answers.length) - 1];
        if (answer === "never") return new Promise<string>(() => undefined);
        return typeof answer === "string"
          ? Promise.resolve(answer)
          : Promise.reject(answer);
      },
      {
        signal: controller.signal,
        onWaiting: () => said.push("waiting"),
        onStopped: () => {
          said.push("stopped");
          return setup.onStopped();
        },
      },
      {
        now: () => now,
        random: () => 0.5,
        sleep: (ms) => {
          now += ms;
          return Promise.resolve();
        },
        visible: () => isVisible(),
      },
    );
  return { begin, tries, said, controller, setup };
};
const STEP = RETRY_MS + RETRY_SPREAD_MS / 2;

describe("startWhenOpen", () => {
  it("starts at once when games are open, and says nothing", async () => {
    const { begin, said } = run(["game"]);
    expect(await begin()).toBe("game");
    expect(said).toEqual([]);
  });

  it("waits through the pause, the restart and the return of the bots", async () => {
    const { begin, tries } = run([
      PAUSED,
      new TypeError("Failed to fetch"),
      new ApiError("Request failed: 502 Bad Gateway", 502),
      NO_BOT,
      "game",
    ]);
    expect(await begin()).toBe("game");
    expect(tries).toEqual([0, STEP, 2 * STEP, 3 * STEP, 4 * STEP]);
  });

  it("does not wait for a refusal that is no pause", async () => {
    for (const refusal of [
      NO_BOT,
      new TypeError("Failed to fetch"),
      new ApiError("The bots are busy right now.", 503),
    ]) {
      const { begin, said } = run([refusal]);
      expect(await begin().catch((cause: unknown) => cause)).toBe(refusal);
      expect(said).toEqual([]);
    }
  });

  it("ends the wait for a refusal that a restart does not explain", async () => {
    const cannotPlay = new ApiError("That bot cannot play this", 409);
    const { begin } = run([PAUSED, cannotPlay]);
    expect(await begin().catch((cause: unknown) => cause)).toBe(cannotPlay);
  });

  it("stops after ten minutes", async () => {
    const { begin, tries, said } = run([PAUSED]);
    expect(await begin().catch((cause: Error) => cause.message)).toBe(
      "nobody tries again",
    );
    expect(tries.at(-1)).toBeGreaterThanOrEqual(GIVE_UP_MS);
    expect(tries.at(-2)).toBeLessThan(GIVE_UP_MS);
    expect(said.at(-1)).toBe("stopped");
  });

  it("goes on after that when the player tries again", async () => {
    const triesInTenMinutes = Math.ceil(GIVE_UP_MS / STEP) + 1;
    const { begin, said, setup } = run([
      ...Array<Error>(triesInTenMinutes).fill(PAUSED),
      "game",
    ]);
    setup.onStopped = () => Promise.resolve();
    expect(await begin()).toBe("game");
    expect(said.filter((word) => word === "stopped")).toHaveLength(1);
  });

  it("ends the wait when the new server refuses the phone app's build", async () => {
    const refused = new UpdateNeededError("Wall Game has a new version.");
    const { begin, tries } = run([PAUSED, refused]);
    expect(await begin().catch((cause: Error) => cause)).toBe(refused);
    expect(tries).toHaveLength(2);
  });

  it("starts no game while the player looks at another tab", async () => {
    const { begin, tries, setup } = run([PAUSED, "game"]);
    const shown = Promise.withResolvers<void>();
    setup.hideUntil(shown.promise);
    const game = begin();
    await Bun.sleep(5);
    expect(tries).toHaveLength(1);
    shown.resolve();
    expect(await game).toBe("game");
  });

  it("lets the player cancel while a request hangs", async () => {
    const { begin, controller, setup, tries } = run([PAUSED, "never"]);
    setup.onTry = () => {
      if (tries.length === 2)
        setTimeout(() => controller.abort(new Error("cancelled")), 1);
    };
    expect(await begin().catch((cause: Error) => cause.message)).toBe(
      "cancelled",
    );
  });
});
