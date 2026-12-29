/**
 * The server takes no request before it knows the deleted logins
 * (server/index.ts): without them, it would let such a login in.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { type AddressInfo, connect, createServer } from "node:net";
import postgres from "postgres";
import {
  setupEphemeralDb,
  teardownEphemeralDb,
  type TestDbHandle,
} from "../setup-db";

let database: TestDbHandle;
beforeAll(async () => {
  database = await setupEphemeralDb();
}, 120_000);
afterAll(() => teardownEphemeralDb(database.container), 60_000);

const freePort = async () => {
  const probe = Bun.serve({ fetch: () => new Response(), port: 0 });
  const port = probe.port!;
  await probe.stop(true);
  return port;
};

test("it waits for the database, and then refuses a deleted login", async () => {
  const sql = postgres(database.connectionUrl, { max: 1 });
  await sql`INSERT INTO account_deletions (user_id, auth_user_id, requested_at)
    VALUES (1, 'kp_gone', now())`;
  await sql.end();

  // The database is behind a door that is closed at first.
  const real = new URL(database.connectionUrl);
  const doorPort = await freePort();
  const door = createServer((client) => {
    const target = connect(Number(real.port || 5432), real.hostname);
    client.pipe(target).pipe(client);
    client.on("error", () => target.destroy());
    target.on("error", () => client.destroy());
  });
  const behindDoor = new URL(real);
  behindDoor.hostname = "127.0.0.1";
  behindDoor.port = String(doorPort);

  const port = await freePort();
  const child = Bun.spawn(
    ["bun", new URL("../../server/index.ts", import.meta.url).pathname],
    {
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: String(port),
        DATABASE_URL: behindDoor.href,
        KINDE_DOMAIN: "http://127.0.0.1:1",
        FRONTEND_URL: "http://localhost:5173",
      },
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  const ask = () =>
    fetch(`http://127.0.0.1:${port}/api/me`, {
      headers: { "x-test-user-id": "kp_gone" },
    });
  try {
    // Its first try has failed.
    const { value } = await child.stderr.getReader().read();
    expect(new TextDecoder().decode(value)).toContain("deleted logins (1/");
    const early = await ask().then(
      () => "an answer",
      () => "none",
    );
    expect(early).toBe("none");

    await new Promise<void>((resolve) => door.listen(doorPort, resolve));
    expect((door.address() as AddressInfo).port).toBe(doorPort);
    let first: Response | undefined;
    for (let n = 0; n < 150 && !first; n++) {
      first = await ask().catch(() => undefined);
      if (!first) await Bun.sleep(100);
    }
    expect(await first?.json()).toEqual({ user: null });
  } finally {
    child.kill();
    await child.exited;
    door.close();
  }
}, 40_000);
