/**
 * The server's side of the phone app's updates (server/app-build.ts), on the
 * whole real server: only a real port can upgrade a socket. The database address
 * is never a real one.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAppBundle, type AppBundle } from "../server/app-build";
import type { AppBuild } from "../shared/contracts/app-build";

const SITE = "http://localhost:5173";
const APP = "capacitor://localhost";
const RIGHT = "00000000000000aa";
const OLD = "00000000000000bb";
const PAGE = "<html>the app's page</html>";
const hash = createHash("sha256").update(PAGE).digest("hex");
const BUILD: AppBuild = {
  id: RIGHT,
  files: [{ name: "assets/a b.html", hash }],
  apps: {
    ios: { oldest: "1.0", store: "https://apple.test" },
    android: { oldest: "1.0", store: "https://google.test" },
  },
};

const folder = mkdtempSync(join(tmpdir(), "app-bundle-"));
const servers: Record<string, ReturnType<typeof Bun.serve>> = {};
beforeAll(async () => {
  process.env.DATABASE_URL = "postgres://inert:inert@127.0.0.1:1/inert";
  process.env.KINDE_DOMAIN ??= "https://example.kinde.com";
  process.env.KINDE_CLIENT_ID ??= "test-client-id";
  process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";
  await Bun.write(join(folder, "assets/a b.html"), PAGE);
  writeFileSync(join(folder, "secret.txt"), "not in the list");
  const { createApp } = await import("../server/app");
  const serve = (appBundle?: AppBundle) => {
    const { app, websocket } = createApp({ appBundle });
    return Bun.serve({ port: 0, fetch: app.fetch, websocket });
  };
  servers.normal = serve({ folder, build: BUILD });
  servers.missing = serve("missing");
  servers.development = serve();
});
afterAll(async () => {
  for (const server of Object.values(servers)) await server.stop(true);
  rmSync(folder, { recursive: true });
});

const ask = (path: string, init?: RequestInit, server = "normal") =>
  fetch(new URL(path, servers[server].url), init);
const from = (origin: string, build?: string) => ({
  headers: { origin, ...(build && { "x-app-build": build }) },
});

describe("requests on /api", () => {
  test("the right build passes", async () => {
    const settings = await ask("/api/settings", from(APP, RIGHT));
    expect(settings.status).toBe(401);
  });

  test.each([OLD, undefined])("build %p is refused", async (build) => {
    // Also a route that is not there, and exactly /api/me alone is open.
    for (const path of ["/api/settings", "/api/none", "/api/me/guest-games"]) {
      const response = await ask(path, from(APP, build));
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "update-needed" });
      // Else the page cannot read why.
      expect(response.headers.get("access-control-allow-origin")).toBe(APP);
    }
  });

  test("a preflight passes, and allows the header", async () => {
    const response = await ask("/api/games", {
      method: "OPTIONS",
      headers: {
        origin: APP,
        "access-control-request-method": "POST",
        "access-control-request-headers": "x-app-build",
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-headers")).toContain(
      "X-App-Build",
    );
  });

  test("who am I, log-out and the deletion are open to each app", async () => {
    expect((await ask("/api/me", from(APP, OLD))).status).toBe(200);
    for (const path of [
      "/api/app/session",
      "/api/app/logout",
      "/api/account/delete",
    ]) {
      const response = await ask(path, { method: "POST", ...from(APP, OLD) });
      expect(response.status).not.toBe(409);
    }
  });

  test("the site is never checked", async () => {
    expect((await ask("/api/settings", from(SITE))).status).toBe(401);
    expect((await ask("/api/settings", from(SITE, OLD))).status).toBe(401);
    expect((await ask("/api/settings")).status).toBe(401);
  });
});

describe("sockets", () => {
  /** How a socket ends: its close code, or "open" when it stays. */
  const open = (path: string, origin: string, server = "normal") =>
    new Promise<number | "open">((resolve) => {
      const url = new URL(path, servers[server].url);
      url.protocol = "ws:";
      // Bun's own option, which the DOM's type does not have.
      const options = { headers: { origin } } as unknown as string[];
      const socket = new WebSocket(url, options);
      socket.onclose = ({ code }) => resolve(code);
      socket.onopen = () =>
        setTimeout(() => {
          resolve("open");
          socket.close();
        }, 100);
    });
  const PATHS = ["/ws/lobby", "/ws/live-games", "/ws/eval/g", "/ws/games/none"];

  test.each(PATHS)("%s closes with 4426 for another build", async (path) => {
    expect(await open(path, APP)).toBe(4426);
    expect(await open(`${path}?build=${OLD}`, APP)).toBe(4426);
    expect(await open(path, SITE)).not.toBe(4426);
    expect(await open(`${path}?build=${RIGHT}`, APP)).not.toBe(4426);
  });

  test("the right build gets the socket", async () => {
    expect(await open(`/ws/lobby?build=${RIGHT}`, APP)).toBe("open");
    // The game is gone: the game route's own answer.
    expect(await open(`/ws/games/none?token=t&build=${RIGHT}`, APP)).toBe(4404);
  });

  test("a refused build uses up no ticket", async () => {
    const sessions = await import("../server/app-sessions");
    const userOfTicket = spyOn(sessions, "userOfTicket").mockResolvedValue(
      null,
    );
    await open(`/ws/games/none?ticket=t&build=${OLD}`, APP);
    expect(userOfTicket).not.toHaveBeenCalled();
    await open(`/ws/games/none?ticket=t&build=${RIGHT}`, APP);
    expect(userOfTicket).toHaveBeenCalledTimes(1);
    userOfTicket.mockRestore();
  });
});

describe("the files", () => {
  test("build.json is what the server runs, and nobody keeps it", async () => {
    const response = await ask("/app/build.json", from(APP));
    expect(await response.json()).toEqual(BUILD);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(response.headers.get("access-control-allow-origin")).toBe(APP);
  });

  test("a file of the list, byte for byte, kept for a year", async () => {
    const response = await ask(`/app/files/${hash}/assets/a%20b.html`);
    expect(await response.text()).toBe(PAGE);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "cache-control": "public, max-age=31536000, immutable, no-transform",
      "content-type": "application/octet-stream",
      "x-robots-tag": "noindex",
    });
  });

  test.each([
    `/app/files/${"0".repeat(64)}/assets/a%20b.html`,
    `/app/files/${hash}/secret.txt`,
    `/app/files/${hash}/..%2Fsecret.txt`,
    "/app/files/",
    "/app",
    "/app/anything",
  ])("%s is a 404 that nobody keeps", async (path) => {
    const response = await ask(path);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Not found");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  test("a look goes into the log, without what has not its form", async () => {
    const info = spyOn(console, "info").mockImplementation(() => undefined);
    await ask(
      `/app/build.json?from=${OLD}&system=ios&app=1.10&failed=${RIGHT}`,
    );
    await ask("/app/build.json?from=%0Ahello&system=x&app=1.&failed=a%20b");
    const lines = info.mock.calls.map(([line]) => line as string);
    info.mockRestore();
    expect(lines).toEqual([
      `[app-look] system=ios app=1.10 from=${OLD} failed=${RIGHT}`,
      "[app-look]",
    ]);
  });
});

test("without the files, the site goes on and the app is refused", async () => {
  expect((await ask("/api/settings", from(SITE), "missing")).status).toBe(401);
  expect((await ask("/api/me", from(APP), "missing")).status).toBe(200);
  const refused = await ask("/api/settings", from(APP, RIGHT), "missing");
  expect(refused.status).toBe(409);
  expect((await ask("/app/build.json", {}, "missing")).status).toBe(404);
});

test("on a developer's computer nothing is checked", async () => {
  const settings = await ask("/api/settings", from(APP), "development");
  expect(settings.status).toBe(401);
  expect((await ask("/app/build.json", {}, "development")).status).toBe(404);
});

test("only production looks for the files, and a fault stops no server", () => {
  const before = process.env.NODE_ENV;
  const error = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    expect(loadAppBundle(folder)).toBeUndefined();
    process.env.NODE_ENV = "production";
    expect(loadAppBundle(folder)).toBe("missing");
    writeFileSync(join(folder, "build.json"), "{");
    expect(loadAppBundle(folder)).toBe("missing");
    writeFileSync(join(folder, "build.json"), JSON.stringify(BUILD));
    expect(loadAppBundle(folder)).toEqual({ folder, build: BUILD });
    expect(error).toHaveBeenCalledTimes(2);
  } finally {
    process.env.NODE_ENV = before;
    error.mockRestore();
  }
});
