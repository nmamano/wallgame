/** Every 10 minutes, and once at the start. Never two runs of one job at once. */
const SWEEP_EVERY_MS = 10 * 60 * 1000;

export const startSweep = (tag: string, job: () => Promise<void>): void => {
  let isRunning = false;
  const sweep = () => {
    if (isRunning) return;
    isRunning = true;
    job()
      .catch((error: unknown) => console.error(`[${tag}] sweep failed`, error))
      .finally(() => {
        isRunning = false;
      });
  };
  sweep();
  setInterval(sweep, SWEEP_EVERY_MS).unref();
};
