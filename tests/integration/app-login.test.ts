/**
 * The phone app's sign-in through the real server and the real Kinde library,
 * with a local stand-in for Kinde: from the phone's browser window to the app's
 * session (server/app-login.ts). The site's own sign-in must not notice it.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { StartedTestContainer } from "testcontainers";
import { LINK_GUEST_GAMES_COOKIE } from "../../shared/contracts/user";
import { setupEphemeralDb, teardownEphemeralDb } from "../setup-db";

const APP = "capacitor://localhost";
const VERIFIER = "v".repeat(43);
const challengeOf = (verifier: string) =>
  createHash("sha256").update(verifier).digest("base64url");

/** The stand-in gives a login to each code: the code is the person's id. */
let refusesCodes = false;
let knowsPerson = true;
const keyPair = generateKeyPair("RS256");
const kinde = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/oauth2/token") {
      const sub = new URLSearchParams(await request.text()).get("code")!;
      if (refusesCodes)
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      const token = await new SignJWT({ sub })
        .setProtectedHeader({ alg: "RS256", kid: "k" })
        .setExpirationTime("1h")
        .sign((await keyPair).privateKey);
      return Response.json({
        access_token: token,
        id_token: token,
        refresh_token: "refresh",
      });
    }
    if (pathname === "/oauth2/v2/user_profile") {
      const token = request.headers.get("authorization")!.split(".")[1];
      const { sub } = JSON.parse(
        Buffer.from(token, "base64url").toString(),
      ) as { sub: string };
      return Response.json(knowsPerson ? { id: sub } : { errors: [] });
    }
    const key = await exportJWK((await keyPair).publicKey);
    return Response.json({ keys: [{ ...key, alg: "RS256", kid: "k" }] });
  },
});

let container: StartedTestContainer | undefined;
let server: ReturnType<typeof Bun.serve>;
let db: typeof import("../../server/db").db;
let logins: typeof import("../../server/db/schema/users").userAuthTable;
let deleted: typeof import("../../server/deleted-logins");

beforeAll(async () => {
  ({ container } = await setupEphemeralDb());
  process.env.KINDE_DOMAIN = `http://localhost:${kinde.port}`;
  process.env.KINDE_CLIENT_ID = "test-client-id";
  // The library takes only 40 to 60 letters and digits.
  process.env.KINDE_CLIENT_SECRET = "t".repeat(45);
  process.env.KINDE_REDIRECT_URI = "http://localhost:5173/api/callback";
  ({ db } = await import("../../server/db"));
  ({ userAuthTable: logins } = await import("../../server/db/schema/users"));
  deleted = await import("../../server/deleted-logins");
  const { app, websocket } = (await import("../../server/app")).createApp();
  server = Bun.serve({ port: 0, fetch: app.fetch, websocket });
}, 120_000);
afterAll(async () => {
  await server.stop(true);
  await kinde.stop(true);
  await teardownEphemeralDb(container);
}, 60_000);

let count = 0;
let person: string;
beforeEach(() => {
  person = `kp_${++count}`;
  refusesCodes = false;
  knowsPerson = true;
});
afterEach(() => {
  setSystemTime();
});

/** A window of the phone's browser: no redirect is followed. */
const open = (path: string, cookie = "") =>
  fetch(new URL(path, server.url), {
    redirect: "manual",
    headers: { cookie },
  });
const cookiesSet = (response: Response) =>
  Object.fromEntries(
    response.headers.getSetCookie().map((line) => {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      return [pair.slice(0, at), pair.slice(at + 1)];
    }),
  );
const locationOf = (response: Response) =>
  new URL(response.headers.get("location")!, "https://site.invalid");

const start = async (action = "login", challenge = challengeOf(VERIFIER)) => {
  const response = await open(
    `/api/app/login?action=${action}&challenge=${challenge}`,
  );
  expect(response.status).toBe(302);
  const address = locationOf(response);
  return {
    response,
    address,
    state: address.searchParams.get("state")!,
    cookie: `app_login=${cookiesSet(response).app_login}`,
  };
};
const finish = (state: string, cookie: string, query = `code=${person}`) =>
  open(`/api/callback?${query}&state=${state}`, cookie);
/** The one-time code of a whole login. */
const codeOfLogin = async () => {
  const { state, cookie } = await start();
  const address = locationOf(await finish(state, cookie));
  expect(address.origin + address.pathname).toBe(
    "https://wallgame.io/app/auth",
  );
  expect([...address.searchParams.keys()]).toEqual(["code"]);
  return address.searchParams.get("code")!;
};

const post = (path: string, body: object, token?: string) =>
  fetch(new URL(path, server.url), {
    method: "POST",
    headers: {
      origin: APP,
      "content-type": "application/json",
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
const exchange = async (code: string, verifier = VERIFIER) => {
  const response = await post("/api/app/session", { code, verifier });
  return {
    status: response.status,
    body: (await response.json()) as { token?: string; code?: string },
  };
};
const me = async (token: string) => {
  const response = await fetch(new URL("/api/me", server.url), {
    headers: { origin: APP, authorization: `Bearer ${token}` },
  });
  return ((await response.json()) as { user?: { id: string } }).user?.id;
};
const accountsOf = (authUserId: string) =>
  db.select().from(logins).where(eq(logins.authUserId, authUserId));
/** Runs `use` and gives all that the server wrote into its log. */
const logOf = async (use: () => Promise<unknown>) => {
  const spies = (["log", "info", "warn", "error"] as const).map((method) =>
    spyOn(console, method).mockImplementation(() => undefined),
  );
  try {
    await use();
    return spies.flatMap((spy) =>
      spy.mock.calls.map((line) => line.map(String).join(" ")),
    );
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
};

describe("the start", () => {
  test.each([
    ["login", null],
    ["register", "registration"],
    ["something", null],
  ])("%s always makes Kinde ask who it is", async (action, page) => {
    const { address, response } = await start(action);
    expect(address.pathname).toBe("/oauth2/auth");
    expect(address.searchParams.get("prompt")).toBe("login");
    expect(address.searchParams.get("start_page")).toBe(page);
    expect(address.searchParams.get("redirect_uri")).toBe(
      "http://localhost:5173/api/callback",
    );
    expect(response.headers.getSetCookie()).toHaveLength(1);
    const [cookie] = response.headers.getSetCookie();
    expect(cookie).toContain("Path=/api/callback");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Max-Age=86400");
  });

  test("never takes the state of a login on the site", async () => {
    const response = await open(
      `/api/app/login?challenge=${challengeOf(VERIFIER)}`,
      "ac-state-key=of-the-site",
    );
    expect(locationOf(response).searchParams.get("state")).toMatch(
      /^[\w-]{43}$/,
    );
    expect(Object.keys(cookiesSet(response))).toEqual(["app_login"]);
  });

  test("many at once do not mix their states", async () => {
    const all = await Promise.all(Array.from({ length: 50 }, () => start()));
    for (const { state, cookie } of all)
      expect(cookie).toBe(`app_login=${state}.${challengeOf(VERIFIER)}`);
    expect(new Set(all.map(({ state }) => state)).size).toBe(50);
  });

  test.each(["", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}.`])(
    "a challenge %p is refused",
    async (challenge) => {
      const response = await open(`/api/app/login?challenge=${challenge}`);
      expect(response.status).toBe(400);
      expect(response.headers.getSetCookie()).toEqual([]);
    },
  );
});

describe("a whole login", () => {
  test("makes the account and a session that is this player", async () => {
    const code = await codeOfLogin();
    // A login that nobody finishes leaves nothing.
    expect(await accountsOf(person)).toHaveLength(0);
    const { status, body } = await exchange(code);
    expect(status).toBe(200);
    expect(Object.keys(body)).toEqual(["token"]);
    expect(await me(body.token!)).toBe(person);
    expect(await accountsOf(person)).toHaveLength(1);
  });

  test("a second login is the same account, in its own session", async () => {
    const first = (await exchange(await codeOfLogin())).body.token!;
    const second = (await exchange(await codeOfLogin())).body.token!;
    expect(second).not.toBe(first);
    expect([await me(first), await me(second)]).toEqual([person, person]);
    expect(await accountsOf(person)).toHaveLength(1);
  });

  test("writes no secret and no person into the log", async () => {
    const secrets: string[] = [person, VERIFIER];
    const lines = await logOf(async () => {
      const code = await codeOfLogin();
      await open(`/app/auth?code=${code}`);
      secrets.push(code, (await exchange(code)).body.token!);
    });
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of secrets)
      expect(lines.filter((line) => line.includes(secret))).toEqual([]);
  });

  test("moves the guest games of the phone to the new account", async () => {
    const body = { anonymousId: crypto.randomUUID() };
    expect((await post("/api/me/guest-games", body)).status).toBe(401);
    const { token } = (await exchange(await codeOfLogin())).body;
    const response = await post("/api/me/guest-games", body, token);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ linked: 0, newAccount: true });
  });
});

describe("the one-time code", () => {
  test("is good once", async () => {
    const code = await codeOfLogin();
    expect((await exchange(code)).status).toBe(200);
    expect(await exchange(code)).toMatchObject({
      status: 400,
      body: { code: "bad-code" },
    });
  });

  test("is gone after a try with another verifier", async () => {
    const code = await codeOfLogin();
    for (const verifier of ["w".repeat(43), VERIFIER])
      expect(await exchange(code, verifier)).toMatchObject({
        status: 400,
        body: { code: "bad-code" },
      });
    expect(await accountsOf(person)).toHaveLength(0);
  });

  test("its challenge is no verifier", async () => {
    const code = await codeOfLogin();
    expect((await exchange(code, challengeOf(VERIFIER))).status).toBe(400);
  });

  test("ends after a minute", async () => {
    const [early, late] = [await codeOfLogin(), await codeOfLogin()];
    const now = Date.now();
    setSystemTime(now + 50_000);
    expect((await exchange(early)).status).toBe(200);
    setSystemTime(now + 61_000);
    expect((await exchange(late)).status).toBe(400);
  });

  test("a made-up one is refused", async () => {
    for (const code of ["", "x", "A".repeat(43)])
      expect((await exchange(code)).body.code).toBe("bad-code");
  });
});

describe("which login a callback ends", () => {
  /** What the browser keeps of a login that began on the site. */
  const site = "ac-state-key=of-the-site";
  const signedIn = `${site}; access_token=a; id_token=i; refresh_token=r; post_auth_path=%2Fgame%2Fabc`;

  test("the app's: no cookie of the site is set or removed", async () => {
    const { state, cookie } = await start();
    const response = await finish(state, `${signedIn}; ${cookie}`);
    expect(locationOf(response).pathname).toBe("/app/auth");
    expect(response.headers.getSetCookie()).toEqual([
      "app_login=; Max-Age=0; Path=/api/callback",
    ]);
  });

  test("the site's, with a login of the app still open: as ever", async () => {
    const { cookie } = await start();
    for (const cookies of [signedIn, `${signedIn}; ${cookie}`]) {
      const response = await finish("of-the-site", cookies);
      expect(locationOf(response).pathname).toBe("/game/abc");
      const set = cookiesSet(response);
      expect(Object.keys(set).sort()).toEqual(
        [
          "ac-state-key",
          "access_token",
          "id_token",
          "refresh_token",
          "post_auth_path",
          LINK_GUEST_GAMES_COOKIE,
        ].sort(),
      );
      expect(set.refresh_token).toBe("refresh");
    }
  });

  test("another state, or no cookie: neither the app's nor a login", async () => {
    const { state, cookie } = await start();
    const other = await start();
    const lines = await logOf(async () => {
      for (const [itsState, cookies] of [
        [other.state, cookie],
        [state, ""],
        [state, `app_login=${state}`],
        ["", "app_login=."],
      ]) {
        const response = await finish(itsState, cookies);
        expect(locationOf(response).pathname).toBe("/profile");
        expect(cookiesSet(response).access_token).toBeUndefined();
      }
    });
    expect(
      lines.filter((line) => line.includes('"no state cookie"')),
    ).toHaveLength(4);
  });
});

describe("a login that does not finish goes back to the app", () => {
  const failed = async (query?: string) => {
    const { state, cookie } = await start();
    let response!: Response;
    const lines = await logOf(async () => {
      response = await finish(state, cookie, query);
    });
    expect(response.headers.get("location")).toBe(
      "https://wallgame.io/app/auth?error=failed",
    );
    expect(Object.keys(cookiesSet(response))).toEqual(["app_login"]);
    return lines.filter((line) => line.startsWith("[auth]"));
  };

  test("Kinde refuses the person", async () => {
    expect(await failed("error=access_denied")).toEqual([
      '[auth] app sign-in not finished reason="Authorization server reported an error: access_denied"',
    ]);
  });

  test("Kinde refuses its code", async () => {
    refusesCodes = true;
    expect(await failed()).toEqual([
      "[auth] app sign-in not finished reason=invalid_grant",
    ]);
  });

  test("Kinde does not say who it is", async () => {
    knowsPerson = false;
    expect(await failed()).toEqual([
      '[auth] app sign-in not finished reason="Kinde gave a profile without an id"',
    ]);
  });
});

describe("the login of a deleted account", () => {
  afterEach(() => deleted.forgetDeletedLogin(person));

  test("is told so, and gets no code", async () => {
    deleted.addDeletedLogin(person);
    const { state, cookie } = await start();
    const response = await finish(state, cookie);
    expect(response.headers.get("location")).toBe(
      "https://wallgame.io/app/auth?error=deleted",
    );
  });

  test("also when it is deleted before the code is used", async () => {
    const [before, code] = [await codeOfLogin(), await codeOfLogin()];
    expect((await exchange(before)).status).toBe(200);
    deleted.addDeletedLogin(person);
    expect(await exchange(code)).toMatchObject({
      status: 403,
      body: { code: "account-deleted" },
    });
  });
});

describe("the page that opens the app", () => {
  const CODE = "c".repeat(43);
  const linkOf = async (query: string) => {
    const response = await open(`/app/auth${query}`);
    expect(response.status).toBe(200);
    return /href="([^"]*)"/.exec(await response.text())![1];
  };
  const link = (answer: string) =>
    `intent://wallgame.io/app/auth?${answer}#Intent;scheme=https;package=io.wallgame.app;end`;

  test("has a button with the answer, and nothing else of the address", async () => {
    expect(await linkOf(`?code=${CODE}`)).toBe(link(`code=${CODE}`));
    expect(await linkOf("?error=deleted")).toBe(link("error=deleted"));
    for (const query of [
      "",
      "?error=failed",
      `?code=${encodeURIComponent('"><script>')}`,
      `?code=${CODE}%0A`,
      "?error=%22%3E",
    ])
      expect(await linkOf(query)).toBe(link("error=failed"));
  });

  test("is kept by nobody and told to nobody", async () => {
    const response = await open(`/app/auth?code=${CODE}`);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "cache-control": "no-store, no-transform",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    });
    expect(await response.text()).not.toContain("<script");
  });
});
