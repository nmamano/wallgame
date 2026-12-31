/**
 * After a log-in or a sign-up the player goes back to the page they left
 * (task B), never to another site.
 *
 * No database and no call to Kinde: /api/login and /api/register only build
 * the Kinde URL (see logout.test.ts for the same harness). A callback that
 * works needs a real Kinde code, so its two lines are covered through
 * `takeReturnPath` and `markSignedIn` on a bare Hono app. One that fails is
 * tested whole, with the real Kinde library against a local stand-in for Kinde.
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  jest,
  spyOn,
} from "bun:test";
import { Hono } from "hono";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { LINK_GUEST_GAMES_COOKIE } from "../shared/contracts/user";
import {
  markSignedIn,
  RETURN_COOKIE,
  safeReturnPath,
  signInFailureReason,
  takeReturnPath,
} from "../server/routes/auth-return";

let createApp: typeof import("../server/app").createApp;

/** What the stand-in answers when the server exchanges a sign-in's code. */
let tokenAnswer: (asked: URLSearchParams) => Response | Promise<Response>;
const refuseTheCode = () =>
  Response.json({ error: "invalid_grant" }, { status: 400 });
const noKeys = () => new Response("unavailable", { status: 503 });
/** Its public keys, for the check of a token. */
let keysAnswer: () => Response | Promise<Response>;
const fakeKinde = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/oauth2/token")
      return tokenAnswer(new URLSearchParams(await request.text()));
    if (pathname === "/oauth2/v2/user_profile")
      return Response.json({ id: "kp_player" });
    return keysAnswer();
  },
});

beforeEach(() => {
  tokenAnswer = refuseTheCode;
  keysAnswer = noKeys;
});

afterAll(async () => {
  await fakeKinde.stop(true);
});

beforeAll(async () => {
  process.env.DATABASE_URL = "postgres://inert:inert@127.0.0.1:5432/inert";
  process.env.KINDE_DOMAIN = `http://localhost:${fakeKinde.port}`;
  process.env.KINDE_CLIENT_ID ??= "test-client-id";
  // The library takes only 40 to 60 letters and digits.
  process.env.KINDE_CLIENT_SECRET = "t".repeat(45);
  process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";
  ({ createApp } = await import("../server/app"));
});

/** The return cookie a response sets, or "cleared", or null if untouched. */
const returnCookie = (response: Response): string | null => {
  const cookie = response.headers
    .getSetCookie()
    .find((line) => line.startsWith(`${RETURN_COOKIE}=`));
  if (!cookie) return null;
  if (/max-age=0/i.test(cookie)) return "cleared";
  return cookie;
};

describe("safeReturnPath", () => {
  it("keeps a page of this site, with its query", () => {
    expect(safeReturnPath("/game/abc")).toBe("/game/abc");
    expect(safeReturnPath("/puzzle/game/EDP5pYum/38?utm_source=video")).toBe(
      "/puzzle/game/EDP5pYum/38?utm_source=video",
    );
    expect(safeReturnPath("/")).toBe("/");
  });

  it("refuses anything that could leave the site", () => {
    for (const raw of [
      "https://evil.example/",
      "//evil.example/x",
      "/.//evil.example",
      "/%2e//evil.example",
      "/x/..//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "/%0a//evil.example".replace("%0a", "\n"),
      "evil.example",
      "javascript:alert(1)",
      "",
      null,
      undefined,
      `/${"a".repeat(600)}`,
    ]) {
      expect(safeReturnPath(raw)).toBeNull();
    }
  });

  it("refuses the auth routes themselves (no second round trip)", () => {
    expect(safeReturnPath("/api/login")).toBeNull();
    expect(safeReturnPath("/api/register?return=/")).toBeNull();
    expect(safeReturnPath("/api")).toBeNull();
    // A page whose name only starts with "api" is a page.
    expect(safeReturnPath("/apiary")).toBe("/apiary");
  });
});

describe("/api/register and /api/login keep the return path", () => {
  for (const route of ["/api/register", "/api/login"]) {
    it(`${route}?return=<site page> keeps it for 30 minutes`, async () => {
      const response = await createApp().app.request(
        `${route}?return=${encodeURIComponent("/game/abc?x=1")}`,
      );
      expect(response.status).toBe(302);
      const cookie = returnCookie(response);
      expect(cookie).toContain(
        `${RETURN_COOKIE}=${encodeURIComponent("/game/abc?x=1")}`,
      );
      expect(cookie).toMatch(/Max-Age=1800/);
      expect(cookie).toMatch(/Path=\//);
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Lax/);
    });

    it(`${route} with no or a foreign return clears an old one`, async () => {
      for (const query of ["", "?return=%2F%2Fevil.example"]) {
        const response = await createApp().app.request(`${route}${query}`, {
          headers: { cookie: `${RETURN_COOKIE}=%2Fold` },
        });
        expect(response.status).toBe(302);
        expect(returnCookie(response)).toBe("cleared");
      }
    });
  }
});

describe("the state cookie of a sign-in", () => {
  // Without a lifetime it is gone when the phone closes the browser, and the
  // player leaves the browser to read the code in their email.
  for (const route of ["/api/register", "/api/login"]) {
    it(`${route} keeps it for a day`, async () => {
      const response = await createApp().app.request(route);
      const cookie = response.headers
        .getSetCookie()
        .find((line) => line.startsWith("ac-state-key="));
      expect(cookie).toMatch(/Max-Age=86400;/);
    });
  }

  it("goes away with its use", async () => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await createApp().app.request(
        "/api/callback?code=abc&state=used",
        { headers: { cookie: "ac-state-key=used" } },
      );
      expect(
        response.headers
          .getSetCookie()
          .filter((line) => line.startsWith("ac-state-key=")),
      ).toEqual(["ac-state-key=; Max-Age=0; Path=/"]);
    } finally {
      log.mockRestore();
    }
  });
});

describe("the guest-game link cookie", () => {
  const linkCookie = (response: Response) =>
    response.headers
      .getSetCookie()
      .find((line) => line.startsWith(`${LINK_GUEST_GAMES_COOKIE}=`));

  it("is set after a sign-in, readable by the page, for 10 minutes", async () => {
    // The callback's call, on a bare app: the real callback needs a Kinde code.
    const app = new Hono().get("/cb", (c) => {
      markSignedIn(c);
      return c.redirect(takeReturnPath(c));
    });
    const cookie = linkCookie(await app.request("/cb"));
    expect(cookie).toContain(`${LINK_GUEST_GAMES_COOKIE}=1`);
    expect(cookie).toMatch(/Max-Age=600/);
    expect(cookie).not.toMatch(/HttpOnly/);
  });

  // The server decides on the account's age, so neither start of the flow
  // touches it. A stray /api/login after a sign-up used to clear the old
  // sign-up mark and lose the link (2026-11-30).
  for (const route of ["/api/login", "/api/register"]) {
    it(`${route} leaves it alone`, async () => {
      const response = await createApp().app.request(route, {
        headers: { cookie: `${LINK_GUEST_GAMES_COOKIE}=1` },
      });
      expect(linkCookie(response)).toBeUndefined();
    });
  }
});

describe("the callback's destination", () => {
  const app = new Hono().get("/cb", (c) => c.redirect(takeReturnPath(c)));
  const callback = (cookie?: string) =>
    app.request("/cb", cookie ? { headers: { cookie } } : {});

  it("goes to the kept page, once", async () => {
    const response = await callback(
      `${RETURN_COOKIE}=${encodeURIComponent("/game/abc")}`,
    );
    expect(response.headers.get("location")).toBe("/game/abc");
    expect(returnCookie(response)).toBe("cleared");
  });

  it("goes home with no cookie, or with a cookie that leaves the site", async () => {
    expect((await callback()).headers.get("location")).toBe("/");
    const forged = await callback(
      `${RETURN_COOKIE}=${encodeURIComponent("//evil.example")}`,
    );
    expect(forged.headers.get("location")).toBe("/");
  });
});

describe("a sign-in that does not finish", () => {
  const STATE = "state-value-1234";
  const OTHER_STATE = "state-value-5678";

  /** The callback's answer, and what it wrote to the log. */
  const callback = async (query: string, cookie?: string) => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await createApp().app.request(`/api/callback${query}`, {
        headers: cookie ? { cookie } : {},
      });
      return { response, logged: log.mock.calls.flat().map(String) };
    } finally {
      log.mockRestore();
    }
  };

  for (const [name, query, cookie, reason] of [
    ["no parameters", "", undefined, '"no state cookie"'],
    [
      "the state cookie is gone",
      `?code=abc&state=${STATE}`,
      undefined,
      '"no state cookie"',
    ],
    [
      "the cookie is of another sign-in",
      `?code=abc&state=${STATE}`,
      `ac-state-key=${OTHER_STATE}`,
      '"wrong state"',
    ],
    [
      "Kinde reports a refused sign-in",
      `?error=access_denied&state=${STATE}`,
      `ac-state-key=${STATE}`,
      '"Authorization server reported an error: access_denied"',
    ],
  ] as const) {
    it(`${name}: goes to the page with the sign-in links`, async () => {
      const { response, logged } = await callback(query, cookie);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/profile");
      // Not signed in: the page must not send the browser's id.
      expect(
        response.headers
          .getSetCookie()
          .some((line) => line.startsWith(`${LINK_GUEST_GAMES_COOKIE}=`)),
      ).toBe(false);
      expect(logged).toEqual([`[auth] sign-in not finished reason=${reason}`]);
    });
  }

  it("goes there too when Kinde refuses the code", async () => {
    const { response, logged } = await callback(
      `?code=abc&state=${STATE}`,
      `ac-state-key=${STATE}`,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/profile");
    expect(logged).toEqual([
      "[auth] sign-in not finished reason=invalid_grant",
    ]);
  });

  it("goes there too when Kinde never answers, after 10 seconds", async () => {
    const asked = Promise.withResolvers<void>();
    tokenAnswer = () => {
      asked.resolve();
      return new Promise<Response>(() => undefined);
    };
    jest.useFakeTimers();
    try {
      const answer = callback(
        `?code=abc&state=${STATE}`,
        `ac-state-key=${STATE}`,
      );
      await asked.promise;
      jest.advanceTimersByTime(9_999);
      expect(await Promise.race([answer, Promise.resolve("waiting")])).toBe(
        "waiting",
      );
      jest.advanceTimersByTime(1);
      const { response, logged } = await answer;
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/profile");
      expect(logged).toEqual([
        '[auth] sign-in not finished reason="no answer from Kinde in time"',
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("goes there too when Kinde's keys do not load, and logs no part of the token", async () => {
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const token = [
      part({ alg: "RS256" }),
      part({ sub: "kp_made_up", email: "made-up@example.com" }),
      "signature",
    ].join(".");
    tokenAnswer = () =>
      Response.json({
        access_token: token,
        id_token: token,
        refresh_token: "refresh-made-up",
      });
    const { response, logged } = await callback(
      `?code=abc&state=${STATE}`,
      `ac-state-key=${STATE}`,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/profile");
    expect(logged).toEqual([
      "[auth] sign-in not finished reason=INVALID_TOKEN_MEMORY_COMMIT",
    ]);
    // No sign-in without a checked token.
    expect(
      response.headers
        .getSetCookie()
        .filter((line) => /^(access|id)_token=[^;]/.test(line)),
    ).toEqual([]);
  });

  it("keeps text from the address on one short log line", async () => {
    const { logged } = await callback(
      `?error=${encodeURIComponent(`a\n[auth] fake line ${"x".repeat(5000)}`)}`,
    );
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toContain("\n");
    expect(logged[0]?.length).toBeLessThan(300);
  });

  it("never puts the state or the client secret in the reason", () => {
    for (const message of [
      `Authentication flow: Received: ${STATE} | Expected: State not found`,
      `Authentication flow: State mismatch. Received: ${STATE} | Expected: ${OTHER_STATE}`,
      `Invalid client secret ${STATE}`,
    ]) {
      const reason = signInFailureReason(new Error(message));
      expect(reason).not.toContain("state-value");
      expect(reason.length).toBeGreaterThan(0);
    }
  });
});

// One pair for all tests: the library asks for the public keys once.
const keyPair = generateKeyPair("RS256");
const goodKeys = async () => {
  const key = await exportJWK((await keyPair).publicKey);
  return Response.json({ keys: [{ ...key, alg: "RS256", kid: "k" }] });
};
const login = async (sub: string, expires: string) =>
  new SignJWT({ sub })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuedAt(0)
    .setExpirationTime(expires)
    .sign((await keyPair).privateKey);

describe("a good sign-in, while the browser still has an old login", () => {
  // The old login has expired, so the server would have to renew it.
  for (const [name, renewal] of [
    ["Kinde refuses to renew the old one", refuseTheCode],
    [
      "Kinde does not answer for the old one",
      () => new Promise<Response>(() => undefined),
    ],
  ] as const) {
    it(`${name}: the new login counts, and nobody asks about the old one`, async () => {
      const fresh = await login("kp_new", "1h");
      const old = await login("kp_old", "-1h");
      const asked: (string | null)[] = [];
      keysAnswer = goodKeys;
      tokenAnswer = (form) => {
        asked.push(form.get("grant_type"));
        if (form.get("grant_type") === "refresh_token") return renewal();
        return Response.json({
          access_token: fresh,
          id_token: fresh,
          refresh_token: "refresh-new",
        });
      };

      const response = await createApp().app.request(
        "/api/callback?code=abc&state=st",
        {
          headers: {
            cookie: `ac-state-key=st; access_token=${old}; id_token=${old}; refresh_token=refresh-old; ${RETURN_COOKIE}=%2Fgame%2Fabc`,
          },
        },
      );

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/game/abc");
      expect(asked).toEqual(["authorization_code"]);
      // What the browser has afterward: its last word for each cookie counts.
      const kept = new Map(
        response.headers.getSetCookie().map((line) => {
          const [pair] = line.split(";");
          return [pair.split("=")[0], pair.split("=")[1]] as const;
        }),
      );
      expect(kept.get("access_token")).toBe(fresh);
      expect(kept.get("id_token")).toBe(fresh);
      expect(kept.get("refresh_token")).toBe("refresh-new");
    });
  }
});

describe("a login stays in the browser for 15 days", () => {
  const LOGIN = ["access_token", "id_token", "refresh_token"];
  /** The lifetime in seconds that the answer gives to each login cookie. */
  const lifetimes = (response: Response) =>
    LOGIN.map((name) => {
      const line = response.headers
        .getSetCookie()
        .findLast((cookie) => cookie.startsWith(`${name}=`));
      return line && Number(/Max-Age=(\d+)/.exec(line)?.[1]);
    });
  const FIFTEEN_DAYS = 15 * 24 * 60 * 60;
  const newLogin = async () => {
    const token = await login("kp_player", "1h");
    return Response.json({
      access_token: token,
      id_token: token,
      refresh_token: "refresh-new",
    });
  };
  const expired = async () => {
    const old = await login("kp_player", "-1h");
    return `access_token=${old}; id_token=${old}; refresh_token=refresh-old`;
  };

  it("after a sign-in", async () => {
    keysAnswer = goodKeys;
    tokenAnswer = newLogin;
    const response = await createApp().app.request(
      "/api/callback?code=abc&state=st",
      { headers: { cookie: "ac-state-key=st" } },
    );
    expect(lifetimes(response)).toEqual(LOGIN.map(() => FIFTEEN_DAYS));
  });

  it("and again after each renewal", async () => {
    keysAnswer = goodKeys;
    tokenAnswer = newLogin;
    const response = await createApp().app.request("/api/me", {
      headers: { cookie: await expired() },
    });
    expect(await response.json()).toEqual({ user: { id: "kp_player" } });
    expect(lifetimes(response)).toEqual(LOGIN.map(() => FIFTEEN_DAYS));
  });

  it("and a login that Kinde no longer renews makes a guest, once", async () => {
    keysAnswer = goodKeys;
    const response = await createApp().app.request("/api/me", {
      headers: { cookie: await expired() },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ user: null });
    expect(lifetimes(response)).toEqual([0, 0, 0]);
  });
});

describe("an expired login that Kinde does not renew in time", () => {
  it("stays in the browser, and the next request renews it", async () => {
    const old = await login("kp_player", "-1h");
    const fresh = await login("kp_player", "1h");
    const cookie = `access_token=${old}; id_token=${old}; refresh_token=refresh-old`;
    const me = () =>
      createApp().app.request("/api/me", { headers: { cookie } });
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    const asked = Promise.withResolvers<void>();
    const late = Promise.withResolvers<Response>();
    const renewed = () =>
      Response.json({
        access_token: fresh,
        id_token: fresh,
        refresh_token: "refresh-new",
      });
    keysAnswer = goodKeys;
    tokenAnswer = () => {
      asked.resolve();
      return late.promise;
    };
    jest.useFakeTimers();
    try {
      const answer = me();
      await asked.promise;
      jest.advanceTimersByTime(10_000);
      const cutOff = await answer;
      // Not "a guest": the player is still signed in.
      expect(cutOff.status).toBe(500);
      expect(cutOff.headers.getSetCookie()).toEqual([]);
    } finally {
      jest.useRealTimers();
      log.mockRestore();
    }
    late.resolve(renewed());

    // Kinde takes the old key again and gives the same answer, at least for 90
    // seconds (measured in its test area, 2026-12-30).
    tokenAnswer = renewed;
    const next = await me();
    expect(await next.json()).toEqual({ user: { id: "kp_player" } });
    expect(next.headers.getSetCookie().join()).toContain(
      "refresh_token=refresh-new",
    );
  });
});
