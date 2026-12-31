/**
 * The 4090's render budget, read in the background (Wall Game Director,
 * 2026-10-29, with the Warden's budget of the same day in
 * ~/nil/infra/DESKTOP-COMPUTE.md). The budget is the TOTAL of Chromium
 * workers of all render jobs that run on the desktop at one time, and of
 * their memory labels. Both limits are the Warden's: desktop-status prints
 * them, with the reason, and this file holds no copy (2026-12-30: a copy
 * kept 12 threads when the Warden gave 20 with the screen unlocked).
 * desktop-run enforces both on each job (cgroup v2: CPUQuota, MemoryMax), so
 * a memory label must be above what the job uses.
 *
 * desktop-status takes about 10 s, so the app reads it in the background
 * and a job start uses the last reading, at most MAX_AGE_MS old. A job
 * waits (it stays queued and does not fail) on budget=WAIT, on a WSL with
 * less than 6 GB available, on less than 4 GB of free VRAM (the bots come
 * first), on a reading that is too old, and while the budget is in use.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

export const BUDGET = {
  /**
   * The most workers of a job. The renderer takes up to 16, but no job above
   * 12 has had its memory measured (memoryGb).
   */
  perJob: 12,
  /** Fewer workers than this is not worth a start: wait for more. */
  minPerJob: 4,
  /** The most workers of a job with the small memory label (memoryGb). */
  smallJob: 6,
  minWslFreeGb: 6,
  minVramFreeMib: 4096,
};
export const MAX_AGE_MS = 60_000;
/** desktop-run's own margin for a job in its reserved room (planOwnRoom). */
const OWN_ROOM_SPARE_GB = 4;
/**
 * desktop-run's memory label in GB for a job of `workers`. The desktop stops
 * a job that needs more, and a label that is too large keeps the job waiting
 * while the memory is in fact free. Measured peaks of 124 jobs, 2026-12-22
 * to 12-31: a lint or a capture (1 worker) at most 1.8 GB, 4 or 6 workers at
 * most 3.4 GB, 12 workers at most 5.7 GB.
 */
const memoryGb = (workers) =>
  workers === 1 ? 3 : workers <= BUDGET.smallJob ? 5 : 8;
/** The label as desktop-run takes it. */
export const memoryFor = (workers) => `${memoryGb(workers)}G`;
export const READ_EVERY_MS = 20_000;
/**
 * The minutes of the UTC day that the 4090 keeps free for the Wall Game
 * backup mirror (~/nil/infra/DESKTOP-COMPUTE.md: "Keep 10:15-10:50 UTC
 * free"). A job that started before it may run into it.
 */
export const BACKUP_WINDOW = { from: 10 * 60 + 15, to: 10 * 60 + 50 };

/**
 * How a job's progress line starts while the job waits for room: in the
 * app's queue, or in desktop-run's own line (lineWait). crew.mjs prints it.
 */
export const WAITS = "waiting for the 4090: ";

/**
 * Why desktop-run holds a job in its line, from one line of its stderr, or
 * null for any other line. desktop-run knows more than desktop-status (a
 * reservation, another waiting job), so it can hold a job that the app
 * started. Its end time is this box's clock, not UTC: left out.
 */
export const lineWait = (line) =>
  /^desktop-run: waits \(until [^)]*\): (.+)$/.exec(line)?.[1] ?? null;

/** How the names of the app's jobs start: a reservation is for a prefix. */
const NAME_PREFIX = "wg-video-";

/**
 * A job's desktop-run NAME: desktop-run allows a-z, 0-9 and -, and game
 * ids are mixed case. Its unit is job-<UTC time>-<NAME>.
 */
export const desktopName = (jobId) =>
  `${NAME_PREFIX}${createHash("sha256").update(jobId).digest("hex").slice(0, 12)}`;

/**
 * desktop-status's output as facts. `jobs` are the running job units of
 * every user of the desktop, by id (the folder name under ~/jobs).
 * @param {string} text
 */
export const parseStatus = (text) => {
  const value = (key) => new RegExp(`^${key}=(.*)$`, "m").exec(text)?.[1];
  const budget = value("budget") ?? "";
  const gpu = /^(\d+) %, (\d+) MiB, (\d+) MiB$/.exec(value("gpu") ?? "");
  const free = /^(\d+) of/.exec(value("wsl_free_ram_gb") ?? "");
  const jobs = [...text.matchAll(/^ {2}job-(\S+)\.service running$/gm)].map(
    (m) => m[1],
  );
  const max = /^max (\d+) threads(?:\. (.*?)\.?$)?/.exec(budget);
  // The memory labels of all running jobs, the app's too. No line: not
  // known, and desktop-run has the last word at the start.
  const held = /^\d+ of \d+ threads, (\d+) of (\d+) GB memory$/.exec(
    value("held") ?? "",
  );
  // What a reservation keeps free and its jobs do not hold yet
  // (Warden, 2026-12-28). One that is for our jobs too does not block them.
  // No line: not known, and desktop-run has the last word at the start.
  const reserved = /^(\d+) threads, (\d+) GB(?: \((.*)\))?$/.exec(
    value("reserved") ?? "",
  );
  const reservedFor = reserved?.[3] ?? null;
  // Each reservation, with what is left of it at its end (Warden,
  // 2026-12-31): "wg-video- until 20:00Z 6/6G" is 6 threads and 6 GB.
  const each = (reservedFor?.split("; ") ?? []).map((r) => {
    const left = / (\d+)\/(\d+)G$/.exec(r);
    return {
      // As desktop-run matches a name: a shorter prefix is ours too.
      ours: r
        .split(" ")[0]
        .split(",")
        .some((x) => x !== "" && NAME_PREFIX.startsWith(x)),
      threads: left ? Number(left[1]) : null,
      gb: left ? Number(left[2]) : null,
    };
  });
  const sumOf = (list) =>
    list.every((r) => r.threads !== null)
      ? {
          threads: list.reduce((sum, r) => sum + r.threads, 0),
          gb: list.reduce((sum, r) => sum + r.gb, 0),
        }
      : null;
  const sum = reserved && {
    threads: Number(reserved[1]),
    gb: Number(reserved[2]),
  };
  const ours = each.filter((r) => r.ours);
  const theirs = each.filter((r) => !r.ours);
  const none = { threads: 0, gb: 0 };
  // Without the numbers of each one, only the sum is known: it is theirs
  // when no reservation is ours, and ours when all are.
  const forOthers =
    (sum && (sumOf(theirs) ?? (ours.length === 0 ? sum : none))) || none;
  const ownRoom =
    sum && ours.length > 0
      ? (sumOf(ours) ?? (theirs.length === 0 ? sum : null))
      : null;
  return {
    wait: budget.startsWith("WAIT") ? budget : null,
    /** The thread limit, or null when the budget line gives none. */
    maxThreads: max ? Number(max[1]) : null,
    /** Why the limit is what it is, in desktop-status's words. */
    limitReason: max?.[2] ?? null,
    heldGb: held ? Number(held[1]) : null,
    totalGb: held ? Number(held[2]) : null,
    wslFreeGb: free ? Number(free[1]) : null,
    vramFreeMib: gpu ? Number(gpu[3]) - Number(gpu[2]) : null,
    reserved: forOthers.threads,
    reservedGb: forOthers.gb,
    reservedFor,
    /** What the reservations keep free for our jobs, or null: not known. */
    ownRoom,
    jobs,
  };
};

/**
 * The start of a job in the room that is reserved for ours, or null:
 * desktop-run starts it there beside jobs that hold more than their share
 * (Warden, 2026-12-31), when the WSL has OWN_ROOM_SPARE_GB more available
 * than the job asks for. Only with no job of ours running: the room is for
 * all of them together.
 * @returns {{ workers: number } | null}
 */
const planOwnRoom = ({ status, own, want }) => {
  const room = status.ownRoom;
  if (!room || own.length > 0) return null;
  const workers = want ?? Math.min(room.threads, BUDGET.smallJob);
  if (workers > room.threads) return null;
  if (want === undefined && workers < BUDGET.minPerJob) return null;
  const gb = memoryGb(workers);
  return gb <= room.gb && gb + OWN_ROOM_SPARE_GB <= status.wslFreeGb
    ? { workers }
    : null;
};

/**
 * What the head of the queue may do now: {workers} or {wait}.
 * `reading` is {at, status, others, othersGb, error}: `others` is the
 * threads of the running jobs that are not the app's, and `othersGb` their
 * memory (null: not known). `own` is the workers of each running job of the
 * app, and `behind` how many jobs wait after this one.
 * `backupWindow` null is for a test that runs at any time of day. `want`
 * is a fixed worker count (a lint asks for 1).
 * @typedef {{ workers: number, wait?: undefined } | { wait: string, workers?: undefined }} Plan
 * @returns {Plan}
 */
export const planJob = ({
  reading,
  own,
  behind,
  now,
  backupWindow = BACKUP_WINDOW,
  want = /** @type {number | undefined} */ (undefined),
}) => {
  const d = new Date(now);
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (backupWindow && minute >= backupWindow.from && minute < backupWindow.to) {
    return {
      wait: "the 4090 is kept free for the backup mirror, 10:15-10:50 UTC",
    };
  }
  if (!reading || reading.error) {
    return {
      wait: `the 4090's status is not known (${reading?.error ?? "not read yet"})`,
    };
  }
  const age = now - reading.at;
  if (age > MAX_AGE_MS) {
    return {
      wait: `the 4090's last status is ${Math.round(age / 1000)} s old`,
    };
  }
  const s = reading.status;
  if (s.wait) return { wait: `desktop-status says ${s.wait}` };
  if (s.maxThreads === null) {
    return {
      wait: "the 4090's status is not known (desktop-status gives no thread limit)",
    };
  }
  if (s.wslFreeGb === null || s.wslFreeGb < BUDGET.minWslFreeGb) {
    return {
      wait: `the WSL has ${s.wslFreeGb ?? "?"} GB available, under ${BUDGET.minWslFreeGb} GB`,
    };
  }
  if (s.vramFreeMib === null || s.vramFreeMib < BUDGET.minVramFreeMib) {
    return {
      wait: `the GPU has ${s.vramFreeMib ?? "?"} MiB free, under ${BUDGET.minVramFreeMib} MiB (the bots come first)`,
    };
  }
  const open = planSharedRoom({ reading, own, behind, want });
  return open.wait ? (planOwnRoom({ status: s, own, want }) ?? open) : open;
};

/**
 * What a job gets from the budget that all users share.
 * @returns {Plan}
 */
const planSharedRoom = ({ reading, own, behind, want }) => {
  const s = reading.status;
  const total = s.maxThreads;
  const used = own.reduce((a, b) => a + b, 0) + reading.others + s.reserved;
  const because = s.limitReason ? `. ${s.limitReason}` : "";
  const inUse = {
    wait: `the 4090's budget is in use: ${used} of ${total} workers${s.reserved > 0 ? `, ${s.reserved} of them reserved: ${s.reservedFor}` : ""}${because}`,
  };
  const free = total - used;
  // desktop-run refuses a job whose label does not fit in the memory total,
  // also when the threads are free.
  const usedGb =
    s.totalGb === null || reading.othersGb === null
      ? null
      : own.reduce((sum, w) => sum + memoryGb(w), 0) +
        reading.othersGb +
        s.reservedGb;
  const fits = (workers) =>
    usedGb === null || usedGb + memoryGb(workers) <= s.totalGb;
  const memoryInUse = (workers) => ({
    wait: `the 4090's memory is in use: ${usedGb} of ${s.totalGb} GB, and the job asks for ${memoryGb(workers)} GB`,
  });
  // A job that asks for a number (a lint: 1, it has no shoot) takes it
  // whenever that much is free.
  if (want !== undefined) {
    if (free < want) return inUse;
    return fits(want) ? { workers: want } : memoryInUse(want);
  }
  // Alone, a job takes all it can; with company (running or waiting),
  // half, so that two run side by side.
  const share =
    own.length === 0 && behind === 0 && reading.others === 0
      ? total
      : Math.floor(total / 2);
  const most = Math.min(share, free, BUDGET.perJob);
  if (most < BUDGET.minPerJob) return inUse;
  const workers = fits(most) ? most : Math.min(most, BUDGET.smallJob);
  return fits(workers) ? { workers } : memoryInUse(workers);
};

/** Run a command; resolve {code, stdout, stderr}. */
const runCommand = (cmd, args, timeoutMs) =>
  new Promise((done) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("error", (err) => {
      clearTimeout(timer);
      done({ code: -1, stdout, stderr: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    });
  });

/**
 * Reads desktop-status (`statusCommand`, [command, ...args]) every
 * READ_EVERY_MS while `wanted()` is true, and the threads of every other
 * running job from its desktop-run meta file (`threadsOf`, one ssh call).
 * The app's own are the units of the jobs it runs now (`own`: their
 * desktopName and workers); a hand run of render-4090.mjs or another app counts as
 * another user's job. Calls `onReading` after each reading.
 */
export const createBudgetReader = ({
  statusCommand,
  threadsOf,
  own,
  wanted,
  onReading,
  everyMs = READ_EVERY_MS,
}) => {
  /**
   * @type {{ at: number, status?: ReturnType<typeof parseStatus>,
   *   others?: number, othersGb?: number | null, error?: string } | null}
   */
  let reading = null;
  let busy = null;
  let timer = null;
  let stopped = false;
  const read = async () => {
    const [cmd, ...args] = statusCommand;
    const out = await runCommand(cmd, args, 30_000);
    const at = Date.now();
    // exit 1 is budget=UNKNOWN, exit 2 budget=WAIT: both still print.
    if (!/^budget=/m.test(out.stdout)) {
      return {
        at,
        error: `desktop-status gave no budget (exit ${out.code})${out.stderr.trim() ? `: ${out.stderr.trim().split("\n").at(-1)}` : ""}`,
      };
    }
    const status = parseStatus(out.stdout);
    const isUnit = (id, name) => id.endsWith(`-${name}`);
    const ownNow = own();
    const foreign = status.jobs.filter(
      (id) => !ownNow.some(({ name }) => isUnit(id, name)),
    );
    // An own job that desktop-status did not see yet is not in its sum.
    const ownGb = ownNow
      .filter(({ name }) => status.jobs.some((id) => isUnit(id, name)))
      .reduce((sum, { workers }) => sum + memoryGb(workers), 0);
    const othersGb =
      status.heldGb === null ? null : Math.max(0, status.heldGb - ownGb);
    let others = 0;
    if (foreign.length > 0) {
      const threads = await threadsOf(foreign);
      if (threads === null) {
        return { at, error: "could not read the other jobs' threads" };
      }
      others = threads;
    }
    return { at, status, others, othersGb };
  };
  const tick = async () => {
    timer = null;
    if (stopped || !wanted()) return;
    busy ??= read().finally(() => (busy = null));
    reading = await busy;
    if (stopped) return;
    // The next tick is set before onReading, whose pump calls wake(): one
    // reading a period, not two.
    timer = setTimeout(tick, everyMs);
    timer.unref?.();
    onReading();
  };
  return {
    latest: () => reading,
    /** Start reading when the queue gets work; a no-op while it reads. */
    wake: () => {
      if (!stopped && timer === null && busy === null) void tick();
    },
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
};
