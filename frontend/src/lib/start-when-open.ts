/**
 * Starts a game now, or waits while the server takes no new games (a deploy,
 * server/games/drain.ts) and starts it when it does. A pause ends with a restart,
 * so in the wait the server can also be gone, or back without its bots.
 */
import { ApiError } from "@/lib/api-error";
import { NEW_GAMES_PAUSED_CODE } from "../../../shared/contracts/games";

/** Between two tries. The random part keeps all waiting pages apart. */
export const RETRY_MS = 15_000;
export const RETRY_SPREAD_MS = 5_000;
/** Then the player decides if the wait goes on. */
export const GIVE_UP_MS = 10 * 60_000;

const isPaused = (cause: unknown) =>
  cause instanceof ApiError && cause.code === NEW_GAMES_PAUSED_CODE;

/** After a pause: no server (a TypeError of fetch), or its bots are not back (404). */
const belongsToPause = (cause: unknown) =>
  cause instanceof TypeError ||
  (cause instanceof ApiError && (cause.status >= 500 || cause.status === 404));

export interface WaitEnvironment {
  now: () => number;
  random: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Resolves when the person can see the page. */
  visible: (signal: AbortSignal) => Promise<void>;
}

const abortable = (
  signal: AbortSignal,
  begin: (done: () => void) => () => void,
) =>
  new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const stop = begin(() => {
      signal.removeEventListener("abort", onAbort);
      stop();
      resolve();
    });
    const onAbort = () => {
      stop();
      reject(signal.reason as Error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

/** A request can hang for minutes when the server goes away: do not wait for it. */
const orAborted = <T>(work: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    signal.throwIfAborted();
    const onAbort = () => reject(signal.reason as Error);
    signal.addEventListener("abort", onAbort, { once: true });
    void work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });

const BROWSER: WaitEnvironment = {
  now: () => Date.now(),
  random: () => Math.random(),
  sleep: (ms, signal) =>
    abortable(signal, (done) => {
      const timer = setTimeout(done, ms);
      return () => clearTimeout(timer);
    }),
  visible: async (signal) => {
    if (document.visibilityState === "visible") return;
    await abortable(signal, (done) => {
      const look = () => document.visibilityState === "visible" && done();
      document.addEventListener("visibilitychange", look);
      return () => document.removeEventListener("visibilitychange", look);
    });
  },
};

export interface Wait {
  signal: AbortSignal;
  onWaiting: () => void;
  /** The wait was too long. Resolves when the player wants to try again. */
  onStopped: () => Promise<void>;
}

/** Throws what `start` throws, unless that is the pause, and the signal's reason. */
export const startWhenOpen = async <T>(
  start: () => Promise<T>,
  { signal, onWaiting, onStopped }: Wait,
  environment = BROWSER,
): Promise<T> => {
  let waitsSince: number | null = null;
  for (;;) {
    try {
      return await orAborted(start(), signal);
    } catch (cause) {
      signal.throwIfAborted();
      const waits =
        isPaused(cause) || (waitsSince !== null && belongsToPause(cause));
      if (!waits) throw cause;
    }
    waitsSince ??= environment.now();
    if (environment.now() - waitsSince >= GIVE_UP_MS) {
      await onStopped();
      waitsSince = environment.now();
      onWaiting();
      continue;
    }
    onWaiting();
    await environment.sleep(
      RETRY_MS + environment.random() * RETRY_SPREAD_MS,
      signal,
    );
    // A game that starts behind another tab is half gone when they look.
    await environment.visible(signal);
  }
};
