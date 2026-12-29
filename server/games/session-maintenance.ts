import { persistCompletedGame } from "./persistence";
import {
  endUnjoinedRematches,
  processRatingUpdate,
  releaseEndedSessions,
  sessionMemoryStats,
} from "./store";

/**
 * Saves each ended game that nobody looks at any more, and releases it. This
 * is also the second try for a game whose save failed when it ended
 * (finish-sequence.ts); while a write still fails, the session stays.
 */
export const sweepEndedSessions = (
  now: number,
  hasConnections: (id: string) => boolean,
  endEngineSessions: (id: string) => void,
): Promise<number> =>
  releaseEndedSessions({
    now,
    hasConnections,
    finalize: async (session) => {
      // A session is released only once it is over, so nothing may still
      // hold an engine session for it.
      endEngineSessions(session.id);
      await processRatingUpdate(session.id);
      await persistCompletedGame(session);
    },
    onError: (id) => {
      console.error("[session-maintenance] save failed; retaining session", {
        gameId: id,
      });
    },
  });

/**
 * Started once by the process entrypoint, never by createApp or an import.
 * Both callbacks come from the game socket route, which server/games must not
 * import.
 */
export function startSessionMaintenance(
  hasConnections: (id: string) => boolean,
  endEngineSessions: (id: string) => void,
) {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void sweepEndedSessions(Date.now(), hasConnections, endEngineSessions)
      .then((released) => {
        const memory = process.memoryUsage();
        console.info("[session-maintenance]", {
          at: new Date().toISOString(),
          released,
          ...sessionMemoryStats(),
          rssBytes: memory.rss,
          heapUsedBytes: memory.heapUsed,
        });
      })
      .catch(() => console.error("[session-maintenance] sweep failed"))
      .finally(() => {
        running = false;
      });
  }, 60_000);
  timer.unref();
  return timer;
}

/**
 * Asks every few seconds, because a pause begins with a file and announces
 * itself to nobody. Outside a pause each round costs one look for that file.
 */
export function startUnjoinedRematchCheck() {
  const timer = setInterval(() => endUnjoinedRematches(), 5_000);
  timer.unref();
  return timer;
}
