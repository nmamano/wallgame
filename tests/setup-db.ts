/**
 * Test database setup using Testcontainers.
 *
 * Spins up an ephemeral PostgreSQL 16 container for each test run.
 * Runs Drizzle migrations against the container.
 * No manual DB setup required - just Docker.
 */
import {
  GenericContainer,
  Wait,
  type StartedTestContainer,
} from "testcontainers";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

export interface TestDbHandle {
  /** Absent when the database lives in the suite-owned shared container. */
  container: StartedTestContainer | undefined;
  connectionUrl: string;
}

const DB_NAME = "testdb";
const DB_USER = "test";
const DB_PASSWORD = "test";

/**
 * When scripts/run-tests.ts owns one Postgres container for the whole run, it
 * tells every child process where it is through this env variable (an admin
 * connection URL into that container). setupEphemeralDb then CLONES a
 * database from the pre-migrated template (~50ms, measured 2026-08-16)
 * instead of starting a container (~2.3s) and migrating it (~0.5s) per file.
 * Board 8ef2a23c.
 *
 * A standalone run (`bun test tests/integration/x.test.ts`) has no runner and
 * no env variable, and keeps the per-file container path unchanged.
 */
export const SHARED_PG_URL_ENV = "WALLGAME_TEST_PG_URL";
export const TEMPLATE_DB_NAME = "wallgame_template";

/**
 * How long ONE attempt at starting the container may take, and how many
 * attempts it gets. Board 04a59d77.
 *
 * These two numbers are not free: every integration suite gives its beforeAll
 * 120_000ms, and this function is the first thing that beforeAll does. The old
 * budget was a single attempt of 120_000ms - exactly the hook budget - so a
 * slow start on a CI runner consumed the whole hook and bun aborted it before
 * anything here could report a cause. What the runner prints for an aborted
 * hook is "a beforeEach/afterEach hook timed out", which names no container;
 * the suite then failed again in its own afterAll, against a database handle
 * that was never assigned, and THAT TypeError was the loudest line in the log.
 * Two failures, neither naming the container that did not start.
 *
 * So the budget has to leave the runner room to hear us: 3 x 30s is 90s of
 * trying and ~30s of headroom, and the error below is raised inside the hook
 * rather than by the runner killing it.
 *
 * 30s is roughly 10x a healthy start. The retry is the actual flake fix -
 * container startup on a shared GitHub runner is transient, and it went green
 * on a rerun of the identical commit.
 */
const CONTAINER_ATTEMPT_TIMEOUT_MS = 30_000;
const CONTAINER_START_ATTEMPTS = 3;

/**
 * Runs `startAttempt` until one succeeds, giving each attempt a wall-clock
 * deadline, and failing with every attempt's cause named.
 *
 * WHY A DEADLINE HERE AND NOT JUST withStartupTimeout: testcontainers applies
 * withStartupTimeout to the WAIT STRATEGY only - `generic-container.js` sets it
 * immediately before `waitForContainer(...)`, which is after the image pull and
 * after container create. Neither of those is covered, so withStartupTimeout on
 * its own cannot promise this function ever returns, and a hanging pull would
 * reproduce exactly the diagnosis-free timeout above. The deadline covers the
 * whole attempt.
 *
 * Exported for `tests/setup-db-retry.test.ts`, which drives it with fakes so
 * the retry and the deadline can be tested without Docker.
 */
export async function startContainerWithRetry(
  startAttempt: () => Promise<StartedTestContainer>,
  attempts: number = CONTAINER_START_ATTEMPTS,
  attemptTimeoutMs: number = CONTAINER_ATTEMPT_TIMEOUT_MS,
): Promise<StartedTestContainer> {
  const failures: string[] = [];

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const started = startAttempt();
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      return await Promise.race([
        started,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(`no result within ${String(attemptTimeoutMs)}ms`),
              ),
            attemptTimeoutMs,
          );
        }),
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      // Not transient, and retrying it would only delay the one message that
      // actually tells the reader what to do.
      if (message.includes("Could not find a working container runtime")) {
        throw new Error(
          "Docker is not running. Please start Docker Desktop and try again.\n" +
            "  macOS: open -a Docker\n" +
            "  Or launch Docker Desktop from Applications.\n" +
            "  Original error: " +
            message,
        );
      }

      failures.push(
        `attempt ${String(attempt)}/${String(attempts)}: ${message}`,
      );

      // We stopped waiting for this attempt, but it may still be starting.
      // Dispose it rather than leave an orphan Postgres behind on every retry.
      void started.then((late) => late.stop()).catch(() => undefined);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    `Postgres testcontainer did not start after ${String(attempts)} attempts ` +
      `of ${String(attemptTimeoutMs)}ms each:\n` +
      failures.map((failure) => `  ${failure}`).join("\n"),
  );
}

/**
 * Starts an ephemeral PostgreSQL container and runs migrations.
 * Sets process.env.DATABASE_URL so that subsequent imports of
 * server modules will use this database.
 *
 * IMPORTANT: Call this BEFORE importing any server modules that
 * depend on the database (e.g., server/db, server/app).
 */
export async function setupEphemeralDb(): Promise<TestDbHandle> {
  const sharedPgUrl = process.env[SHARED_PG_URL_ENV];
  if (sharedPgUrl) {
    return setupSharedDb(sharedPgUrl, TEMPLATE_DB_NAME);
  }

  const containerStartedAt = performance.now();
  const container = await startPostgresContainer();
  const containerReadyAt = performance.now();

  const url = containerConnectionUrl(container, DB_NAME);

  // Set environment variables so the app uses this DB
  process.env.DATABASE_URL = url;
  process.env.NODE_ENV = "test";

  // Run Drizzle migrations on the ephemeral DB.
  //
  // Deliberately NOT retried, and deliberately outside the retry above. Only
  // the container START is flaky. A container that came up and then failed to
  // migrate is a real failure - a broken migration, a schema conflict - and
  // must be reported as one on the first try. Retrying it would turn a
  // reproducible error into three of them and hide the cause behind a delay.
  const migrationClient = postgres(url, { max: 1 });
  const db = drizzle(migrationClient);
  await migrate(db, { migrationsFolder: "drizzle" });
  await migrationClient.end();

  reportDbTiming({
    mode: "container",
    start_ms: containerReadyAt - containerStartedAt,
    migrate_ms: performance.now() - containerReadyAt,
  });

  return { container, connectionUrl: url };
}

/**
 * A database with NO migrations applied, for tests that exercise migrations
 * themselves: the staged-migration files run part of the journal, insert
 * legacy rows, then run the rest, so a pre-migrated template would defeat
 * them. Under the suite runner this is a blank database in the shared
 * container; standalone it is a fresh container's default database - exactly
 * what those files hand-rolled before.
 */
export async function setupBlankEphemeralDb(): Promise<TestDbHandle> {
  const sharedPgUrl = process.env[SHARED_PG_URL_ENV];
  if (sharedPgUrl) {
    return setupSharedDb(sharedPgUrl, undefined);
  }

  const containerStartedAt = performance.now();
  const container = await startPostgresContainer();

  const url = containerConnectionUrl(container, DB_NAME);
  process.env.DATABASE_URL = url;
  process.env.NODE_ENV = "test";

  reportDbTiming({
    mode: "container",
    start_ms: performance.now() - containerStartedAt,
  });

  return { container, connectionUrl: url };
}

const POSTGRES_PORT = 5432;

/**
 * A Postgres container whose host port Docker chooses.
 *
 * The library asks for host port "0". With Docker Desktop, as on the machine of
 * the full check, the engine in the inner machine then counts up through 32768
 * to 60999. The Linux around it takes the ports of its own outgoing connections
 * from that same range. When an old connection still holds the number
 * (TIME-WAIT), the port can stay shut for ever, with no error from Docker.
 * With an empty port the number came from outside that range each time.
 *
 * Measured there on 2026-12-26 (task 3b603504): with "0", 9 of 79 ports never
 * opened, and all 9 had such a connection; with an empty port, 0 of 80. That
 * Docker Desktop fails at the bind fits these numbers, but no log showed it.
 * So this asks with an empty one, as `docker run -p 5432` does. To wait for the
 * port would not help.
 */
export class PostgresTestContainer extends GenericContainer {
  constructor() {
    super("postgres:16-alpine");
    this.withExposedPorts(POSTGRES_PORT);
  }

  protected override beforeContainerCreated(): Promise<void> {
    this.hostConfig.PortBindings = {
      [`${String(POSTGRES_PORT)}/tcp`]: [{ HostPort: "" }],
    };
    return Promise.resolve();
  }
}

/**
 * The one way a Postgres test container is started. The per-file paths above
 * and the suite-owned container in scripts/run-tests.ts both come through
 * here, so the retry-with-deadline behavior (and its known-bad coverage in
 * tests/setup-db-retry.test.ts) applies to every start.
 */
export async function startPostgresContainer(): Promise<StartedTestContainer> {
  // Use GenericContainer instead of PostgreSqlContainer for better Bun compatibility
  return startContainerWithRetry(() =>
    new PostgresTestContainer()
      .withEnvironment({
        POSTGRES_DB: DB_NAME,
        POSTGRES_USER: DB_USER,
        POSTGRES_PASSWORD: DB_PASSWORD,
      })
      .withWaitStrategy(
        Wait.forLogMessage(/database system is ready to accept connections/, 2),
      )
      .withStartupTimeout(CONTAINER_ATTEMPT_TIMEOUT_MS)
      // The container is outside the limits of the job that runs the tests
      // (scripts/full-check.sh), so it has its own: GiB and CPUs.
      .withResourcesQuota({ memory: 0.5, cpu: 1 })
      .start(),
  );
}

export function containerConnectionUrl(
  container: StartedTestContainer,
  dbName: string = DB_NAME,
): string {
  const host = container.getHost();
  const port = container.getMappedPort(POSTGRES_PORT);
  return `postgres://${DB_USER}:${DB_PASSWORD}@${host}:${port}/${dbName}`;
}

let cloneSequence = 0;

/**
 * Creates this file's own database inside the suite-owned container - from
 * the migrated template, or blank when `templateName` is undefined.
 *
 * Nothing ever drops these databases, on purpose: they live inside a
 * container that the runner stops when the run ends, so dropping them buys
 * no isolation and adds a cleanup step that can itself fail. The pid in the
 * name keeps two files' databases apart; the sequence keeps two calls in one
 * file apart.
 */
async function setupSharedDb(
  sharedPgUrl: string,
  templateName: string | undefined,
): Promise<TestDbHandle> {
  const createStartedAt = performance.now();
  cloneSequence += 1;
  const dbName = `test_${String(process.pid)}_${String(cloneSequence)}`;

  const admin = postgres(sharedPgUrl, { max: 1 });
  try {
    // CREATE DATABASE cannot take bind parameters; both names are generated
    // here or are exported constants, never caller input.
    await admin.unsafe(
      templateName
        ? `CREATE DATABASE "${dbName}" TEMPLATE "${templateName}"`
        : `CREATE DATABASE "${dbName}"`,
    );
  } finally {
    await admin.end();
  }

  const url = new URL(sharedPgUrl);
  url.pathname = `/${dbName}`;
  const connectionUrl = url.toString();

  process.env.DATABASE_URL = connectionUrl;
  process.env.NODE_ENV = "test";

  reportDbTiming({
    mode: templateName ? "clone" : "blank",
    create_ms: performance.now() - createStartedAt,
  });

  return { container: undefined, connectionUrl };
}

/**
 * One machine-readable line per DB-setup phase, so the runner can total what
 * the suite spends on infrastructure rather than on tests. scripts/run-tests.ts
 * greps captured output for the `[db-timing]` prefix and sums the key=value
 * pairs; board 8ef2a23c wants the speedup measured, not assumed.
 */
function reportDbTiming(timings: Record<string, number | string>): void {
  const pairs = Object.entries(timings)
    .map(
      ([key, value]) =>
        `${key}=${typeof value === "number" ? String(Math.round(value)) : value}`,
    )
    .join(" ");
  console.log(`[db-timing] ${pairs}`);
}

/**
 * Stops the PostgreSQL container.
 * Call this in afterAll() to clean up.
 */
export async function teardownEphemeralDb(
  container: StartedTestContainer | undefined,
): Promise<void> {
  if (!container) {
    return; // Container was never initialized (setup failed)
  }

  const stopStartedAt = performance.now();
  await container.stop();
  reportDbTiming({ stop_ms: performance.now() - stopStartedAt });
}
