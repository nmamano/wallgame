/**
 * Which files are tests is decided by git, not by a pattern.
 *
 * A hand-maintained include pattern is what broke this: the runner globbed
 * `tests/**` only, so nine test files under frontend/src and one under
 * official-custom-bot-client/src never ran - not locally, and not in CI - and
 * nothing said so. A pattern that lists where tests live is a promise to update
 * it, and that promise is not kept.
 *
 * Nor can the pattern simply widen to the whole repo. `.cache/bun/` and
 * `frontend/.cache/bun/` hold 300+ VENDORED *.test.ts files (zod ships its
 * entire suite inside the package), so a repo-wide glob needs an exclusion
 * list, and that list is a second copy of .gitignore. eslint.config.js already
 * carries one such copy and says so in a comment; a third would be one more
 * thing to keep in step.
 *
 * `--cached --others --exclude-standard` is "tracked files, plus files that are
 * neither tracked nor ignored". The second half matters: a test written five
 * minutes ago and not yet `git add`ed still runs. Skipping a brand-new test is
 * the exact failure this collection rule exists to prevent.
 *
 * Paths are resolved against the current directory, as they were before.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { StartedTestContainer } from "testcontainers";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import {
  containerConnectionUrl,
  SHARED_PG_URL_ENV,
  startPostgresContainer,
  TEMPLATE_DB_NAME,
} from "../tests/setup-db";

function collectTestFiles(): string[] {
  const listed = Bun.spawnSync([
    "git",
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "*.test.ts",
    "*.test.tsx",
    // Three scripts/game-video tests are plain .mjs. Until 2026-11-04 this
    // list had only the two TypeScript forms, so those never ran here or in CI.
    "*.test.mjs",
  ]);

  if (!listed.success) {
    const detail = new TextDecoder().decode(listed.stderr).trim();
    console.error("Cannot list test files: `git ls-files` failed.");
    if (detail) console.error(detail);
    console.error(
      "This runner asks git which files exist, so it needs a git checkout.",
    );
    process.exit(1);
  }

  const files = new TextDecoder()
    .decode(listed.stdout)
    .split("\n")
    .filter((line) => line.length > 0)
    .sort();

  // A run that collects nothing and reports success is the failure this
  // collection rule exists to prevent, so refuse it rather than pass.
  if (files.length === 0) {
    console.error("Found no test files. Run this from the repository root.");
    process.exit(1);
  }

  return files;
}

/**
 * `tests/setup-db.ts` prints one `[db-timing] key=value ...` line per DB-setup
 * phase (container start, migrations, template clone, stop). Summing them
 * across all captured output splits the suite's wall time into infrastructure
 * and actual tests, which is what board 8ef2a23c asks to measure.
 */
function collectDbTimings(totals: Map<string, number>, output: string): void {
  for (const line of output.matchAll(/\[db-timing\] ([^\n]+)/g)) {
    for (const pair of line[1].trim().split(/\s+/)) {
      const [key, value] = pair.split("=");
      const ms = Number(value);
      if (key && Number.isFinite(ms)) {
        totals.set(key, (totals.get(key) ?? 0) + ms);
      }
    }
  }
}

/**
 * The tests that one file skipped, from Bun's output. A test skips itself when
 * the machine lacks something, for example ffmpeg or Chrome, and a run that
 * passes must say so. Bun leaves the names out when an agent runs it
 * (CLAUDECODE); its count is always there.
 */
function skippedTests(output: string): string[] {
  const count = Number(/^ *(\d+) skip$/m.exec(output)?.[1] ?? 0);
  const names = [...output.matchAll(/^\(skip\) (.+)$/gm)].map(([, n]) => n);
  return names.length === count
    ? names
    : new Array<string>(count).fill("(Bun gave no name)");
}

/**
 * scripts/full-check-run.sh reads this line: no test ran, so the run says
 * nothing about the commit.
 */
const NO_DATABASE = "No test file ran: the test database did not start";

/**
 * The server with an empty template database. A fault up to here is the
 * machine's: nothing of the commit has run yet. A migration that fails comes
 * later, and is the commit's.
 */
async function startDatabaseServer(): Promise<{
  container: StartedTestContainer;
  adminUrl: string;
}> {
  try {
    const container = await startPostgresContainer();
    const adminUrl = containerConnectionUrl(container);
    const admin = postgres(adminUrl, { max: 1 });
    try {
      await admin.unsafe(`CREATE DATABASE "${TEMPLATE_DB_NAME}"`);
    } finally {
      await admin.end();
    }
    return { container, adminUrl };
  } catch (error) {
    console.error(error);
    console.log(NO_DATABASE);
    process.exit(1);
  }
}

/**
 * One Postgres container for the whole run, owned by this runner.
 *
 * Before this existed, every integration file started its own container and
 * ran every migration: measured 2026-08-16, 78.1s of the suite's 243.0s went
 * to that churn (ops-private/task-8ef2a23c-before-20260816.log). Now a
 * `wallgame_template` database is created and migrated ONCE, and each file
 * clones it in ~50ms through SHARED_PG_URL_ENV (see tests/setup-db.ts).
 * Isolation is unchanged: every file still gets its own database and its own
 * process. Per-file databases die with the container, so nothing tracks them.
 *
 * The container also makes each run's flake window smaller: one container
 * bring-up per run instead of thirty, and bring-up under memory pressure is
 * the documented way overlapping CI runs kill each other on this box.
 */
async function startSharedPostgres(): Promise<{
  container: StartedTestContainer;
  adminUrl: string;
  setupMs: number;
}> {
  const startedAt = performance.now();
  const { container, adminUrl } = await startDatabaseServer();

  // Migrated here, once, and never touched again: CREATE DATABASE ... TEMPLATE
  // requires that nothing is connected to the template when a file clones it.
  const templateUrl = containerConnectionUrl(container, TEMPLATE_DB_NAME);
  const templateClient = postgres(templateUrl, { max: 1 });
  try {
    await migrate(drizzle(templateClient), { migrationsFolder: "drizzle" });
  } finally {
    await templateClient.end();
  }

  return { container, adminUrl, setupMs: performance.now() - startedAt };
}

/**
 * How many test files run at the same time. Each file has its own process, its
 * own database and its own TMPDIR (runOne), so files do not share state. The
 * TMPDIR matters for state a server keeps in a file: the drain sentinel
 * (server/games/drain.ts) once paused the games of a file that ran beside the
 * drain test (board task 04117f98).
 *
 * One file at a time, the suite took 468 s on auntie-2 (2026-12-03) and about
 * 290 s in the CI test step. Most files spend their time waiting (sockets,
 * timers, child processes), not on the CPU, so 4 files at a time took 96-101 s
 * on auntie-2 (3 runs, 2026-12-04). GitHub's ubuntu-latest runner has 4 CPUs.
 *
 * TEST_WORKERS overrides it, for example TEST_WORKERS=1 to read one file's
 * output without others mixed in around it.
 */
const DEFAULT_WORKERS = 4;

/**
 * First on the tests' PATH: the ffmpeg of test runs, which does not start
 * decode and filter threads for every CPU (see scripts/test-bin/ffmpeg).
 */
const TEST_BIN = resolve(import.meta.dir, "test-bin");

/**
 * These files start first. With 4 workers, the suite cannot end before its
 * slowest file does, so a long file that starts last makes the whole run wait
 * on it alone. Times are one-file-at-a-time on auntie-2, 2026-12-03/04. All
 * other files are much shorter. When a new file gets this slow, add it here:
 * each run prints its 5 slowest files.
 */
const START_FIRST = [
  "scripts/game-video/daily/daily.test.ts", // 48 s
  "tests/integration/offboard-frame-refused.test.ts", // 27 s
  "tests/integration/eval-bar.test.ts", // 24 s
  "tests/integration/bot-12-silent-timeout.test.ts",
  "official-custom-bot-client/src/engine-failure.test.ts",
  "tests/integration/bot-7-connection-lifecycle.test.ts",
];

/**
 * In GitHub Actions, a suite slower than this adds a warning to the run page,
 * so the test step does not grow again without anyone seeing it (board task
 * 2a0b3866: it grew to about 290 s before anyone looked).
 */
const SLOW_SUITE_WARNING_SECONDS = 240;

function readWorkerCount(): number {
  const raw = process.env.TEST_WORKERS;
  if (raw === undefined || raw === "") return DEFAULT_WORKERS;
  const workers = Number(raw);
  if (!Number.isInteger(workers) || workers < 1) {
    console.error(`TEST_WORKERS must be a whole number of 1 or more: ${raw}`);
    process.exit(1);
  }
  return workers;
}

/** The START_FIRST files in their order, then all other files A-Z. */
function orderSlowestFirst(files: string[]): string[] {
  const present = new Set(files);
  for (const file of START_FIRST) {
    if (!present.has(file)) {
      console.warn(
        `START_FIRST names ${file}, which is not a test file. Remove it from scripts/run-tests.ts.`,
      );
    }
  }
  const first = START_FIRST.filter((file) => present.has(file));
  const firstSet = new Set(first);
  return [...first, ...files.filter((file) => !firstSet.has(file))];
}

async function runTests() {
  const testFiles = orderSlowestFirst(collectTestFiles());
  const workers = readWorkerCount();

  console.log(
    `Found ${testFiles.length} test files, running ${workers} at a time\n`,
  );

  const shared = await startSharedPostgres();
  console.log(
    `Shared Postgres ready (template migrated) in ${(shared.setupMs / 1000).toFixed(1)}s`,
  );

  let passed = 0;
  let failed = 0;
  const fileTimes: { file: string; ms: number }[] = [];
  const skipped: string[] = [];
  const dbTimings = new Map<string, number>();
  dbTimings.set("shared_setup_ms", shared.setupMs);
  const suiteStartedAt = performance.now();

  // A file's output is printed in one piece when the file ends, so output from
  // files that run at the same time does not mix.
  const runOne = async (file: string) => {
    const fileStartedAt = performance.now();
    // A temp directory of its own, made empty and removed after the file.
    const fileTmp = mkdtempSync(join(tmpdir(), "wallgame-test-"));
    let stdout: string;
    let stderr: string;
    let exitCode: number;
    try {
      const proc = Bun.spawn([process.execPath, "test", file], {
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          PATH: `${TEST_BIN}${delimiter}${process.env.PATH ?? ""}`,
          [SHARED_PG_URL_ENV]: shared.adminUrl,
          TMPDIR: fileTmp,
        },
      });
      [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      exitCode = await proc.exited;
    } finally {
      rmSync(fileTmp, { recursive: true, force: true });
    }
    const elapsedMs = performance.now() - fileStartedAt;
    fileTimes.push({ file, ms: elapsedMs });
    collectDbTimings(dbTimings, stdout);
    collectDbTimings(dbTimings, stderr);
    for (const name of skippedTests(stderr)) skipped.push(`${file}: ${name}`);
    const elapsed = `${(elapsedMs / 1000).toFixed(1)}s`;
    if (exitCode === 0) {
      passed++;
      console.log(`✓ ${file} passed (${elapsed})`);
    } else {
      failed++;
      console.log(`✗ ${file} failed (${elapsed})`);
      if (stdout.trim()) console.log(stdout.trim());
      if (stderr.trim()) console.error(stderr.trim());
    }
  };

  // Each worker takes the next file from the queue when its file ends.
  const queue = [...testFiles];
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        await runOne(file);
      }
    }),
  );

  const totalSeconds = (performance.now() - suiteStartedAt) / 1000;

  console.log(`\n${"=".repeat(60)}`);
  console.log(`Results: ${passed} passed, ${failed} failed`);
  if (skipped.length > 0) {
    console.log(`Skipped tests: ${skipped.length}`);
    for (const line of skipped.sort()) console.log(`  ${line}`);
  }
  console.log(`Total: ${totalSeconds.toFixed(1)}s with ${workers} workers`);

  if (dbTimings.size > 0) {
    const dbTotalMs = [...dbTimings.values()].reduce((sum, ms) => sum + ms, 0);
    const phases = [...dbTimings.entries()]
      .map(([key, ms]) => `${key}=${(ms / 1000).toFixed(1)}s`)
      .join(" ");
    console.log(
      `DB infrastructure: ${(dbTotalMs / 1000).toFixed(1)}s (${phases})`,
    );
  }

  const slowest = [...fileTimes].sort((a, b) => b.ms - a.ms).slice(0, 5);
  const slowestLines = slowest.map(
    ({ file, ms }) => `${(ms / 1000).toFixed(1)}s ${file}`,
  );
  console.log("Slowest files:");
  for (const line of slowestLines) console.log(`  ${line}`);
  console.log("=".repeat(60));

  if (process.env.GITHUB_ACTIONS && totalSeconds > SLOW_SUITE_WARNING_SECONDS) {
    // A workflow command keeps one line; %0A is its encoded line break.
    const message = [
      `The test suite took ${totalSeconds.toFixed(0)} s, more than ${SLOW_SUITE_WARNING_SECONDS} s. Slowest files:`,
      ...slowestLines,
    ].join("%0A");
    console.log(`::warning title=Slow test suite::${message}`);
  }

  // Stop the container BEFORE process.exit: exit() does not unwind the stack,
  // so a finally around the loop would never run. If this process dies without
  // reaching here (crash, Ctrl-C), testcontainers' reaper removes the
  // container within seconds - same guarantee the per-file path relied on.
  await shared.container.stop();

  process.exit(failed > 0 ? 1 : 0);
}

void runTests();
