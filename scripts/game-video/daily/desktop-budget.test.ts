import { describe, expect, test } from "bun:test";
import {
  MAX_AGE_MS,
  createBudgetReader,
  desktopName,
  memoryFor,
  parseStatus,
  planJob,
} from "./desktop-budget.mjs";

// desktop-status as it printed on 2026-10-29, with the renderer's proof
// job and one of the app's own running.
const FREE = `win_cpu_pct=2
win_locked=False
win_logged_in=True
win_free_ram_gb=14.9
wsl_load=0.37/0.98/1.47 (28 threads)
wsl_free_ram_gb=20 of 24
gpu=0 %, 3270 MiB, 24564 MiB
jobs:
  job-20261029T023345Z-cap1.service running
  job-20261029T024001Z-wg-video-0123456789ab.service running
budget=max 12 threads. Nil may use the PC (screen unlocked).
`;

const status = (text: string) => parseStatus(text);
const now = 1_000_000;
const plan = (
  text: string,
  {
    others = 0,
    othersGb = null,
    own = [],
    behind = 0,
    age = 0,
  }: {
    others?: number;
    othersGb?: number | null;
    own?: number[];
    behind?: number;
    age?: number;
  } = {},
) =>
  planJob({
    reading: { at: now - age, status: status(text), others, othersGb },
    own,
    behind,
    now,
  });

describe("the 4090's budget (desktop-budget.mjs)", () => {
  test("desktop-status as facts", () => {
    expect(status(FREE)).toEqual({
      wait: null,
      maxThreads: 12,
      limitReason: "Nil may use the PC (screen unlocked)",
      heldGb: null,
      totalGb: null,
      wslFreeGb: 20,
      vramFreeMib: 24564 - 3270,
      reserved: 0,
      reservedGb: 0,
      ownRoom: null,
      reservedFor: null,
      jobs: ["20261029T023345Z-cap1", "20261029T024001Z-wg-video-0123456789ab"],
    });
    const wait = FREE.replace(
      /^budget=.*$/m,
      "budget=WAIT: Windows CPU 75%. Wait, or ask Infra & Security.",
    );
    expect(status(wait).wait).toBe(
      "WAIT: Windows CPU 75%. Wait, or ask Infra & Security.",
    );
    expect(
      status("budget=UNKNOWN (Windows did not answer). Do not start a job.")
        .maxThreads,
    ).toBeNull();
  });

  test("alone, a job takes 12 workers, the most with a measured memory, also of 20", () => {
    expect(plan(FREE)).toEqual({ workers: 12 });
    const locked = FREE.replace(
      /^budget=.*$/m,
      "budget=max 20 threads. Nil is away (screen locked).",
    );
    expect(plan(locked)).toEqual({ workers: 12 });
    // With company, half, so that two run side by side.
    expect(plan(locked, { behind: 1 })).toEqual({ workers: 10 });
    expect(plan(locked, { own: [10] })).toEqual({
      workers: 10,
    });
    expect(plan(locked, { own: [10, 10] })).toEqual({
      wait: "the 4090's budget is in use: 20 of 20 workers. Nil is away (screen locked)",
    });
  });

  test("the limit is the one that desktop-status prints, not the screen's", () => {
    // 2026-12-30, Nil's trip: the screen stays unlocked, the Warden gives 20.
    const trip = FREE.replace(
      /^budget=.*$/m,
      "budget=max 20 threads. Nil is on a trip until 01-10.",
    );
    expect(plan(trip)).toEqual({ workers: 12 });
    expect(plan(trip, { others: 9 })).toEqual({ workers: 10 });
    expect(plan(trip, { others: 17 })).toEqual({
      wait: "the 4090's budget is in use: 17 of 20 workers. Nil is on a trip until 01-10",
    });
    expect(plan(FREE.replace(/^budget=.*$/m, "budget=soon"))).toEqual({
      wait: "the 4090's status is not known (desktop-status gives no thread limit)",
    });
  });

  test("a job takes the workers whose memory fits, as desktop-run counts it", () => {
    const at = (held: string, reserved = "0 threads, 0 GB") =>
      `${FREE.replace("max 12 threads", "max 20 threads")}held=${held} GB memory\nreserved=${reserved}\n`;
    // 2026-12-30: 9 of 16 GB held. 10 workers (8 GB) do not fit, 6 (5 GB) do.
    const busy = at("9 of 20 threads, 9 of 16");
    expect(plan(busy, { others: 9, othersGb: 9 })).toEqual({ workers: 6 });
    expect(plan(busy, { others: 9, othersGb: 8 })).toEqual({ workers: 10 });
    expect(plan(busy, { others: 9, othersGb: 12 })).toEqual({
      wait: "the 4090's memory is in use: 12 of 16 GB, and the job asks for 5 GB",
    });
    // The app's own jobs count from their workers, a reservation too.
    expect(plan(busy, { own: [6], others: 5, othersGb: 7 }).wait).toContain(
      "12 of 16 GB",
    );
    expect(
      plan(at("5 of 20 threads, 5 of 16", "2 threads, 6 GB (lab until 1Z)"), {
        others: 5,
        othersGb: 6,
      }).wait,
    ).toContain("12 of 16 GB");
    // A lint or a capture asks for 3 GB, so it starts beside big jobs.
    const lint = (othersGb: number) =>
      planJob({
        reading: { at: now, status: status(busy), others: 9, othersGb },
        own: [],
        behind: 0,
        now,
        want: 1,
      });
    expect(lint(13)).toEqual({ workers: 1 });
    expect(lint(14).wait).toContain("asks for 3 GB");
  });

  test("two at a time unlocked, and the other users' jobs count", () => {
    expect(plan(FREE, { behind: 2 })).toEqual({ workers: 6 });
    expect(plan(FREE, { own: [6], behind: 1 })).toEqual({
      workers: 6,
    });
    expect(plan(FREE, { own: [6, 6] })).toEqual({
      wait: "the 4090's budget is in use: 12 of 12 workers. Nil may use the PC (screen unlocked)",
    });
    // The renderer's 8-worker proof leaves 4.
    expect(plan(FREE, { others: 8 })).toEqual({ workers: 4 });
    expect(plan(FREE, { others: 10 })).toEqual({
      wait: "the 4090's budget is in use: 10 of 12 workers. Nil may use the PC (screen unlocked)",
    });
  });

  test("a reservation's free threads are not ours, unless it names our jobs", () => {
    const line = (l: string) =>
      `${FREE}held=0 of 12 threads, 0 of 16 GB memory\n${l}\n`;
    const lab = line("reserved=6 threads, 4 GB (lab-games until 09:20Z)");
    // 2026-12-28 09:03Z: a preview asked for all 12 and stood in the line.
    expect(plan(lab)).toEqual({ workers: 6 });
    expect(plan(lab, { own: [6] })).toEqual({
      wait: "the 4090's budget is in use: 12 of 12 workers, 6 of them reserved: lab-games until 09:20Z. Nil may use the PC (screen unlocked)",
    });
    expect(plan(line("reserved=0 threads, 0 GB"))).toEqual({ workers: 12 });
    expect(
      plan(line("reserved=4 threads, 6 GB (ve-,wg-video- until 13:00Z)")),
    ).toEqual({ workers: 12 });
    // desktop-run matches a job's name by prefix (VR1, review 251 N1).
    expect(plan(line("reserved=4 threads, 6 GB (wg- until 13:00Z)"))).toEqual({
      workers: 12,
    });
    expect(
      plan(line("reserved=6 threads, 6 GB (wg-gate- until 13:00Z)")),
    ).toEqual({ workers: 6 });
    expect(
      plan(
        line(
          "reserved=10 threads, 8 GB (lab-games until 09:20Z; ve-,wg-video- until 2026-12-29T13:00Z)",
        ),
      ),
    ).toEqual({ workers: 12 });
  });

  test("a job starts in the room reserved for ours when the budget is full", () => {
    // 2026-12-31 14:14Z: 11 of 12 GB held, a capture and the render waited.
    const full = (
      reserved: string,
      {
        free = 12,
        own = [] as number[],
        want = undefined as number | undefined,
      } = {},
    ) =>
      planJob({
        reading: {
          at: now,
          status: status(
            `${FREE.replace("20 of 24", `${free} of 24`)}held=6 of 12 threads, 11 of 12 GB memory\nreserved=${reserved}\n`,
          ),
          others: 6,
          othersGb: 11,
        },
        own,
        behind: 0,
        now,
        want,
      });
    const ours = "6 threads, 6 GB (wg-video- until 20:00Z)";
    expect(full(ours)).toEqual({ workers: 6 });
    expect(full(ours, { want: 1 })).toEqual({ workers: 1 });
    // desktop-run wants 4 GB more available than the job asks for.
    expect(full(ours, { free: 9 })).toEqual({ workers: 6 });
    expect(full(ours, { free: 8 }).wait).toContain("12 GB");
    // Another job of ours may hold the room already.
    expect(full(ours, { own: [6] }).wait).toBeDefined();
    // Room for less than the job, for others, or only a sum with others.
    for (const reserved of [
      "6 threads, 4 GB (wg-video- until 20:00Z)",
      "3 threads, 6 GB (wg-video- until 20:00Z)",
      "0 threads, 0 GB",
      "6 threads, 6 GB (lab-games until 09:20Z)",
      "12 threads, 12 GB (lab-games until 09:20Z; wg-video- until 20:00Z)",
    ]) {
      expect(full(reserved).wait).toBeDefined();
    }
  });

  test("beside another reservation, a job takes what is left of ours", () => {
    // 2026-12-31 17:12Z, others hold 8 of 12 GB: the render waited.
    const line = (rest: string) =>
      `${FREE.replace("max 12 threads", "max 20 threads").replace("20 of 24", "16 of 24")}held=8 of 20 threads, 8 of 12 GB memory\nreserved=${rest}\n`;
    const both = line(
      "14 threads, 10 GB (wg-video- until 20:00Z 6/6G; t-16627d00,t-5b6c710b until 20:00Z 8/4G)",
    );
    expect(status(both)).toMatchObject({
      reserved: 8,
      reservedGb: 4,
      ownRoom: { threads: 6, gb: 6 },
    });
    expect(plan(both, { others: 8, othersGb: 8 })).toEqual({ workers: 6 });
    // The rest of ours is used up: theirs still counts.
    const used = line(
      "9 threads, 4 GB (wg-video- until 20:00Z 1/0G; t-16627d00 until 20:00Z 8/4G)",
    );
    expect(plan(used, { others: 8, othersGb: 8 }).wait).toContain(
      "12 of 12 GB",
    );
    // Only theirs.
    expect(
      status(line("8 threads, 4 GB (t-16627d00 until 20:00Z 8/4G)")),
    ).toMatchObject({ reserved: 8, reservedGb: 4, ownRoom: null });
  });

  test("a job waits on WAIT, low WSL memory, low VRAM, and an old or missing reading", () => {
    expect(
      plan(FREE.replace(/^budget=.*$/m, "budget=WAIT: Windows CPU 75%.")),
    ).toEqual({ wait: "desktop-status says WAIT: Windows CPU 75%." });
    expect(plan(FREE.replace("20 of 24", "5 of 24"))).toEqual({
      wait: "the WSL has 5 GB available, under 6 GB",
    });
    expect(plan(FREE.replace("3270 MiB", "21000 MiB"))).toEqual({
      wait: "the GPU has 3564 MiB free, under 4096 MiB (the bots come first)",
    });
    expect(plan(FREE, { age: MAX_AGE_MS + 1000 })).toEqual({
      wait: "the 4090's last status is 61 s old",
    });
    expect(planJob({ reading: null, own: [], behind: 0, now })).toEqual({
      wait: "the 4090's status is not known (not read yet)",
    });
    expect(
      planJob({
        reading: { at: now, error: "desktop-status gave no budget (exit 255)" },
        own: [],
        behind: 0,
        now,
      }),
    ).toEqual({
      wait: "the 4090's status is not known (desktop-status gave no budget (exit 255))",
    });
  });

  test("the 4090 is kept free for the backup mirror, 10:15-10:50 UTC", () => {
    const at = (hhmm: string) => Date.parse(`2026-10-29T${hhmm}:00Z`);
    const reading = (t: number) => ({
      at: t,
      status: status(FREE),
      others: 0,
      othersGb: null,
    });
    const planAt = (hhmm: string) =>
      planJob({
        reading: reading(at(hhmm)),
        own: [],
        behind: 0,
        now: at(hhmm),
      });
    expect(planAt("10:14")).toEqual({ workers: 12 });
    expect(planAt("10:15")).toEqual({
      wait: "the 4090 is kept free for the backup mirror, 10:15-10:50 UTC",
    });
    expect(planAt("10:49").wait).toContain("backup mirror");
    expect(planAt("10:50")).toEqual({ workers: 12 });
  });

  test("the reader: one reading a period, the app's own units apart, and it stops", async () => {
    const ours = desktopName("v-2026-10-29-1-GAME-p1");
    // A hand run of render-4090.mjs has a wg-video unit too, but not ours.
    const text = FREE.replace(
      "  job-20261029T024001Z-wg-video-0123456789ab.service running",
      `  job-20261029T024001Z-${ours}.service running\n  job-20261029T024002Z-${desktopName("by hand")}.service running`,
    ).concat("held=11 of 12 threads, 15 of 16 GB memory\n");
    const asked: string[][] = [];
    const everyMs = 300;
    const readings: number[] = [];
    const second = Promise.withResolvers<void>();
    const reader = createBudgetReader({
      statusCommand: [
        process.execPath,
        "-e",
        `process.stdout.write(${JSON.stringify(text)})`,
      ],
      threadsOf: (ids: string[]) => {
        asked.push(ids);
        return Promise.resolve(ids.length * 8);
      },
      own: () => [
        { name: ours, workers: 6 },
        // Started after desktop-status looked: not in its sum.
        { name: desktopName("not seen yet"), workers: 6 },
      ],
      wanted: () => true,
      everyMs,
      // As the app's pump does: it wakes the reader after each reading.
      onReading: () => {
        readings.push(performance.now());
        reader.wake();
        if (readings.length === 2) second.resolve();
      },
    });
    reader.wake();
    // Wait for the second reading, not for a fixed time: a reading starts a
    // process, which took over 0.8 s on a busy box (99d71521).
    await second.promise;
    // Without the fix, each wake started another read at once (VR2). A timer
    // may fire up to a few ms early.
    expect(readings[1] - readings[0]).toBeGreaterThan(everyMs - 5);
    expect(asked[0]).toEqual([
      "20261029T023345Z-cap1",
      `20261029T024002Z-${desktopName("by hand")}`,
    ]);
    expect(reader.latest()?.others).toBe(16);
    // 15 GB held, 5 of them by the app's own job.
    expect(reader.latest()?.othersGb).toBe(10);
    reader.stop();
    const stoppedAt = readings.length;
    await Bun.sleep(700);
    expect(readings.length).toBe(stoppedAt);
  });

  test("a lint takes its one worker whenever one is free", () => {
    const lint = (...own: number[]) =>
      planJob({
        reading: { at: now, status: status(FREE), others: 0, othersGb: null },
        own,
        behind: 3,
        now,
        want: 1,
      });
    expect(lint()).toEqual({ workers: 1 });
    expect(lint(6, 5)).toEqual({ workers: 1 });
    expect(lint(6, 6)).toEqual({
      wait: "the 4090's budget is in use: 12 of 12 workers. Nil may use the PC (screen unlocked)",
    });
  });

  test("a job's memory label is above its measured peak (1.8, 3.4 and 5.7 GB)", () => {
    expect(memoryFor(1)).toBe("3G");
    expect(memoryFor(6)).toBe("5G");
    expect(memoryFor(12)).toBe("8G");
  });
});
