/**
 * Who sends a request (server/who-is.ts), and what the phone app's origins may
 * do (server/app-origins.ts). The whole real server on a real port, as only that
 * can upgrade a socket; Kinde's client is replaced, and the database address is
 * never a real one.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import type { UserType } from "@kinde-oss/kinde-typescript-sdk";
import { Hono } from "hono";
import { appCors } from "../server/app-origins";

const SITE = "http://localhost:5173";
const APP = ["capacitor://localhost", "https://localhost"];
const STRANGERS = [
  "https://evil.example",
  "https://localhost:3000",
  "https://localhost.evil.example",
  "http://localhost",
  "capacitor://localhost.evil",
  "null",
];
/** A login that Kinde accepts, by the replaced client below. */
const COOKIE = { cookie: "access_token=a; id_token=b" };
const PROFILE = { id: "kinde-1", email: "a@example.com" } as UserType;

let server: ReturnType<typeof Bun.serve>;
let kinde: typeof import("../server/kinde").kindeClient;
let whoIsModule: typeof import("../server/who-is");

beforeAll(async () => {
  process.env.DATABASE_URL = "postgres://inert:inert@127.0.0.1:1/inert";
  process.env.KINDE_DOMAIN ??= "https://example.kinde.com";
  process.env.KINDE_CLIENT_ID ??= "test-client-id";
  process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";
  const { app, websocket } = (await import("../server/app")).createApp();
  kinde = (await import("../server/kinde")).kindeClient;
  whoIsModule = await import("../server/who-is");
  server = Bun.serve({ port: 0, fetch: app.fetch, websocket });
});
afterAll(() => server.stop(true));

const asksKinde = () => {
  const signedIn = spyOn(kinde, "isAuthenticated").mockResolvedValue(true);
  const profile = spyOn(kinde, "getUserProfile").mockResolvedValue(PROFILE);
  const claim = spyOn(kinde, "getClaimValue").mockResolvedValue(PROFILE.id);
  return { signedIn, profile, claim };
};
let spies: ReturnType<typeof asksKinde>;
beforeEach(() => {
  spies = asksKinde();
});
afterEach(() => {
  spies.signedIn.mockRestore();
  spies.profile.mockRestore();
  spies.claim.mockRestore();
});

const ask = (path: string, init?: RequestInit) =>
  fetch(new URL(path, server.url), init);
const me = async (headers: Record<string, string>) => {
  const response = await ask("/api/me", { headers });
  return [response.status, await response.json()] as unknown;
};
const corsHeaders = (response: Response): string[][] =>
  [...response.headers.entries()]
    .filter(([name]) => name === "vary" || name.startsWith("access-control-"))
    .sort();

describe("who is this", () => {
  test("the site's cookies count, and /me gives the id alone", async () => {
    const signedIn = [200, { user: { id: "kinde-1" } }];
    expect(await me(COOKIE)).toEqual(signedIn);
    expect(await me({ ...COOKIE, origin: SITE })).toEqual(signedIn);
  });

  test.each(APP)("from the app (%s), a cookie never counts", async (origin) => {
    expect(await me({ ...COOKIE, origin })).toEqual([200, { user: null }]);
    const settings = await ask("/api/settings", {
      headers: { ...COOKIE, origin },
    });
    expect(settings.status).toBe(401);
    expect(spies.signedIn).not.toHaveBeenCalled();
  });

  // No app session exists yet, so each one is a bad login. It must not become a
  // guest, nor the person of the cookie.
  test.each(["", "Bearer", "Bearer wrong", "Basic YTpi", "anything"])(
    "a bad login of its own is refused: Authorization %j",
    async (authorization) => {
      const headers = { ...COOKIE, authorization };
      expect((await ask("/api/me", { headers })).status).toBe(401);
      expect((await ask("/api/settings", { headers })).status).toBe(401);
      // A route for guests too, and the game socket.
      const puzzles = await ask("/api/puzzles", { headers });
      expect(puzzles.status).toBe(401);
      expect((await ask("/ws/games/none", { headers })).status).toBe(401);
      expect(spies.signedIn).not.toHaveBeenCalled();
    },
  );

  test("a fault at Kinde is a 500, and a guest where a guest may be", async () => {
    const quiet = [spyOn(console, "error"), spyOn(console, "warn")];
    for (const spy of quiet) spy.mockImplementation(() => undefined);
    const optional = new Hono<import("../server/who-is").Env>().get(
      "/",
      whoIsModule.getOptionalUserMiddleware,
      (c) => c.json({ user: c.get("user") ?? null }),
    );
    const faults = [
      () => spies.signedIn.mockRejectedValue(new Error("no network")),
      () => {
        spies.signedIn.mockResolvedValue(true);
        // What the SDK gives for an error of Kinde's in JSON.
        spies.profile.mockResolvedValue({ errors: [] } as unknown as UserType);
      },
      () => spies.profile.mockRejectedValue(new Error("no network")),
    ];
    try {
      for (const fault of faults) {
        fault();
        expect((await ask("/api/me", { headers: COOKIE })).status).toBe(500);
        const settings = await ask("/api/settings", { headers: COOKIE });
        expect(settings.status).toBe(500);
        const guest = await optional.request("/", { headers: COOKIE });
        expect(await guest.json()).toEqual({ user: null });
      }
    } finally {
      for (const spy of quiet) spy.mockRestore();
    }
  });
});

describe("the app's pages read the API", () => {
  const preflight = (origin: string, path = "/api/games") =>
    ask(path, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type",
      },
    });

  test.each(APP)("%s gets a preflight, without credentials", async (origin) => {
    const response = await preflight(origin);
    expect(response.status).toBe(204);
    expect(corsHeaders(response)).toEqual([
      [
        "access-control-allow-headers",
        "Authorization,Content-Type,X-App-Build",
      ],
      ["access-control-allow-methods", "GET,POST,PUT"],
      ["access-control-allow-origin", origin],
      ["access-control-max-age", "600"],
      ["vary", "Origin, Access-Control-Request-Headers"],
    ]);
  });

  test.each(APP)("%s can read each kind of answer", async (origin) => {
    const readable = [
      ["access-control-allow-origin", origin],
      ["vary", "Origin"],
    ];
    const answers: [number, Response][] = [
      [200, await ask("/api/me", { headers: { origin } })],
      [401, await ask("/api/settings", { headers: { origin } })],
      [404, await ask("/api/none", { headers: { origin } })],
      [
        413,
        await ask("/api/games", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: "x".repeat(70_000),
        }),
      ],
    ];
    for (const [status, response] of answers) {
      expect(response.status).toBe(status);
      expect(corsHeaders(response)).toEqual(readable);
    }
  });

  test("also a route's own refusal, and a fault that no route caught", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => undefined);
    const app = new Hono()
      .use(appCors)
      .get("/429", (c) => c.json({ error: "Too many requests" }, 429))
      .get("/500", () => {
        throw new Error("a fault");
      });
    for (const status of [429, 500]) {
      const response = await app.request(`/${status}`, {
        headers: { origin: APP[0] },
      });
      expect(response.status).toBe(status);
      expect(corsHeaders(response)).toEqual([
        ["access-control-allow-origin", APP[0]],
        ["vary", "Origin"],
      ]);
    }
    quiet.mockRestore();
  });

  test.each([SITE, ...STRANGERS])("nothing new for %s", async (origin) => {
    const refused = await preflight(origin);
    expect(refused.status).toBe(404);
    expect(corsHeaders(refused)).toEqual([]);
    const read = await ask("/api/me", { headers: { origin } });
    expect(read.status).toBe(200);
    expect(corsHeaders(read)).toEqual([]);
  });

  test("the app's origins are not the site's: log-out stays closed", async () => {
    for (const origin of APP) {
      const response = await ask("/api/logout", {
        method: "POST",
        headers: { ...COOKIE, origin },
        redirect: "manual",
      });
      expect(response.status).toBe(403);
    }
  });
});

describe("sockets", () => {
  const opens = (path: string, origin: string) =>
    new Promise<boolean>((resolve) => {
      const url = new URL(path, server.url);
      url.protocol = "ws:";
      // Bun's own option, which the DOM's type does not have.
      const options = { headers: { origin } } as unknown as string[];
      const socket = new WebSocket(url, options);
      socket.onopen = () => {
        socket.close();
        resolve(true);
      };
      socket.onerror = () => resolve(false);
    });
  // A player's socket opens for a game that is gone, to say so.
  const PATHS = ["/ws/lobby", "/ws/live-games", "/ws/games/none?token=t"];

  test.each([SITE, ...APP])("%s opens them", async (origin) => {
    for (const path of PATHS) expect(await opens(path, origin)).toBe(true);
  });

  test.each(STRANGERS)("%s does not", async (origin) => {
    for (const path of PATHS) expect(await opens(path, origin)).toBe(false);
  });

  test("the game socket asks Kinde for the site, never for the app", async () => {
    const headers = (origin: string) => ({ headers: { ...COOKIE, origin } });
    for (const origin of APP) await ask("/ws/games/none", headers(origin));
    expect(spies.signedIn).not.toHaveBeenCalled();
    await ask("/ws/games/none", headers(SITE));
    expect(spies.signedIn).toHaveBeenCalledTimes(1);
  });
});
