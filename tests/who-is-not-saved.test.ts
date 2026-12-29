/**
 * An answer that depends on who asks must not be saved by the browser: after
 * "back" it would show a signed-out player as signed in (board task 775aa390).
 * The rule is in whoIs, so it covers each route that asks.
 *
 * No Postgres: these routes are made here, and /api/me reads no table.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { Hono } from "hono";

let site: Hono;
let app: Hono;

beforeAll(async () => {
  // Before the imports, which read them. Nothing connects to this address.
  process.env.DATABASE_URL = "postgres://inert:inert@127.0.0.1:1/inert";
  process.env.KINDE_DOMAIN ??= "https://example.kinde.com";
  process.env.KINDE_CLIENT_ID ??= "test-client-id";
  process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";
  site = (await import("../server/app")).createApp().app;
  const who = await import("../server/who-is");
  app = new Hono()
    .get("/player", who.getUserMiddleware, (c) => c.json("ok"))
    .get("/anybody", who.getOptionalUserMiddleware, (c) => c.json("ok"))
    .get("/fault", who.getOptionalUserMiddleware, () => {
      throw new Error("a fault behind it");
    })
    .onError((_, c) => c.json("sorry", 500));
});

const PLAYER = { "x-test-user-id": "kp_player" };
const cacheRule = async (response: Response | Promise<Response>) => {
  const { status, headers } = await response;
  return [status, headers.get("Cache-Control")];
};

describe("an answer that depends on who asks", () => {
  test("is not saved, also when it is a refusal or a fault", async () => {
    for (const [path, headers, status] of [
      ["/player", PLAYER, 200],
      ["/player", {}, 401],
      ["/anybody", PLAYER, 200],
      ["/anybody", {}, 200],
      ["/fault", {}, 500],
    ] as const)
      expect([
        path,
        ...(await cacheRule(app.request(path, { headers }))),
      ]).toEqual([path, status, "no-store"]);
  });

  test("holds for /api/me, of a guest and of a player", async () => {
    for (const headers of [{}, PLAYER])
      expect(await cacheRule(site.request("/api/me", { headers }))).toEqual([
        200,
        "no-store",
      ]);
  });
});
