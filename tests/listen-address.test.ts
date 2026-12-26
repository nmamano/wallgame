/**
 * Which networks the server listens on (server/index.ts). The live site needs
 * every network, because its proxy reaches the container from outside; a dev
 * server stays on this machine. Both run the real entrypoint, as its own
 * process.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { networkInterfaces } from "node:os";
import packageJson from "../package.json";
import {
  setupEphemeralDb,
  teardownEphemeralDb,
  type TestDbHandle,
} from "./setup-db";

const indexPath = new URL("../server/index.ts", import.meta.url).pathname;

/** An address of this machine that is not the loopback one. */
const outsideAddress = Object.values(networkInterfaces())
  .flat()
  .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;

const answers = (host: string, port: number) =>
  fetch(`http://${host}:${port}/api/games/drain`).then(
    (res) => res.status === 200,
    () => false,
  );

/** The server listens only when it has read the deleted logins. */
let database: TestDbHandle;
beforeAll(async () => {
  database = await setupEphemeralDb();
}, 120_000);
afterAll(() => teardownEphemeralDb(database.container), 60_000);

/** Starts the server and tells who gets an answer. */
const reach = async (listenAddress: string | undefined) => {
  const probe = Bun.serve({ fetch: () => new Response(), port: 0 });
  const port = probe.port!;
  await probe.stop(true);
  const child = Bun.spawn(["bun", indexPath], {
    env: {
      ...process.env,
      PORT: String(port),
      LISTEN_ADDRESS: listenAddress,
      DATABASE_URL: database.connectionUrl,
      // Skips the built frontend, which a test checkout does not have.
      FRONTEND_URL: "http://localhost:5173",
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    for (let i = 0; i < 100 && !(await answers("127.0.0.1", port)); i++) {
      await Bun.sleep(100);
    }
    return {
      thisMachine: await answers("127.0.0.1", port),
      outside: await answers(outsideAddress!, port),
    };
  } finally {
    child.kill();
    await child.exited;
  }
};

describe("LISTEN_ADDRESS", () => {
  it.skipIf(!outsideAddress)(
    "without it, the server answers from outside (the live site)",
    async () => {
      expect(await reach(undefined)).toEqual({
        thisMachine: true,
        outside: true,
      });
    },
    20_000,
  );

  it.skipIf(!outsideAddress)(
    "with 127.0.0.1, only this machine gets an answer",
    async () => {
      expect(await reach("127.0.0.1")).toEqual({
        thisMachine: true,
        outside: false,
      });
    },
    20_000,
  );

  it("is set by the dev script, and never by the start script", () => {
    expect(packageJson.scripts.dev).toContain(" LISTEN_ADDRESS=127.0.0.1 ");
    expect(packageJson.scripts.start).not.toContain("LISTEN_ADDRESS");
  });
});
