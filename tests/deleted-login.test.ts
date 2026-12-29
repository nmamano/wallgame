/**
 * The login of a deleted account that a browser still has: Kinde's token stays
 * good there for up to a day (server/deleted-logins.ts). No database.
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";

process.env.NODE_ENV = "test";
// Never a real address: "=".
process.env.DATABASE_URL = "postgres://inert:inert@127.0.0.1:1/inert";
process.env.KINDE_DOMAIN ??= "https://example.kinde.com";
process.env.KINDE_CLIENT_ID ??= "test-client-id";
process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";

const COOKIE = { cookie: "access_token=browser; id_token=x; user=y" };

let app: ReturnType<typeof import("../server/app").createApp>["app"];
let kinde: typeof import("../server/kinde").kindeClient;
let logins: typeof import("../server/deleted-logins");
let deletion: typeof import("../server/account-deletion");
let users: typeof import("../server/db/user-helpers");

beforeAll(async () => {
  app = (await import("../server/app")).createApp().app;
  kinde = (await import("../server/kinde")).kindeClient;
  logins = await import("../server/deleted-logins");
  deletion = await import("../server/account-deletion");
  users = await import("../server/db/user-helpers");
});

const standIns = () => ({
  signedIn: spyOn(kinde, "isAuthenticated").mockResolvedValue(true),
  // The login is in the token: as in the SDK, there is none without a cookie.
  claim: spyOn(kinde, "getClaimValue").mockImplementation(async (manager) =>
    (await manager.getSessionItem("access_token")) === "browser"
      ? "kp_1"
      : Promise.reject(new Error("no authentication credential found")),
  ),
  profile: spyOn(kinde, "getUserProfile").mockResolvedValue({
    id: "kp_1",
  } as never),
  callback: spyOn(kinde, "handleRedirectToApp").mockImplementation(
    async (manager) => {
      await manager.setSessionItem("access_token", "browser");
    },
  ),
  goOn: spyOn(deletion, "continueDeletion").mockResolvedValue(undefined),
  ensure: spyOn(users, "ensureUserExists").mockResolvedValue(1),
  error: spyOn(console, "error").mockImplementation(() => undefined),
});
let spies: ReturnType<typeof standIns>;
beforeEach(() => {
  spies = standIns();
  logins.addDeletedLogin("kp_1");
});
afterEach(() => {
  for (const spy of Object.values(spies)) spy.mockRestore();
  logins.forgetDeletedLogin("kp_1");
});

const cookiesOf = (response: Response) => response.headers.getSetCookie();

describe("a tab that is still open", () => {
  test("is a guest, its cookies go, and Kinde is not asked", async () => {
    // Kinde may have no profile for a deleted user: then this would be a 500.
    spies.profile.mockResolvedValue({ errors: [] } as never);
    const response = await app.request("/api/me", { headers: COOKIE });
    expect([response.status, await response.json()]).toEqual([
      200,
      { user: null },
    ]);
    expect(cookiesOf(response).join()).toMatch(/access_token=;.*Max-Age=0/);
    const settings = await app.request("/api/settings", { headers: COOKIE });
    expect(settings.status).toBe(401);
    expect(spies.profile).not.toHaveBeenCalled();
    expect(spies.ensure).not.toHaveBeenCalled();
  });

  test("another player is who they are", async () => {
    spies.claim.mockResolvedValue("kp_2");
    spies.profile.mockResolvedValue({ id: "kp_2" } as never);
    const response = await app.request("/api/me", { headers: COOKIE });
    expect(await response.json()).toEqual({ user: { id: "kp_2" } });
    expect(cookiesOf(response)).toEqual([]);
  });
});

describe("one request", () => {
  test("renews an expired token once, however often it asks", async () => {
    // As the SDK does it: a token that has expired is renewed and set.
    let renewed = 0;
    spies.signedIn.mockImplementation(async (manager) => {
      if ((await manager.getSessionItem("access_token")) !== "new") {
        renewed++;
        await manager.setSessionItem("access_token", "new");
      }
      return true;
    });
    spies.claim.mockImplementation(async (manager) => {
      await kinde.isAuthenticated(manager);
      return "kp_2";
    });
    await app.request("/api/me", { headers: COOKIE });
    expect(renewed).toBe(1);
  });
});

describe("a sign-in while Kinde still has the login", () => {
  const signIn = () => app.request("/api/callback?code=a&state=b");

  test("gets no account and no cookies, and the deletion goes on", async () => {
    const response = await signIn();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/profile?deleted=wait");
    // The last word on each cookie is that it goes.
    const last = cookiesOf(response).findLast((line) =>
      line.startsWith("access_token="),
    );
    expect(last).toMatch(/^access_token=;.*Max-Age=0/);
    expect(cookiesOf(response).join()).not.toContain("link_guest");
    expect(spies.ensure).not.toHaveBeenCalled();
    expect(spies.goOn).toHaveBeenCalledWith("kp_1");
  });

  test("any other login signs in, also when the token cannot be read", async () => {
    for (const claim of [
      () => spies.claim.mockResolvedValue("kp_2"),
      () => spies.claim.mockRejectedValue(new Error("no keys")),
    ]) {
      claim();
      const response = await signIn();
      expect(response.headers.get("location")).toBe("/");
      expect(cookiesOf(response).join()).toContain("access_token=browser");
    }
    expect(spies.goOn).not.toHaveBeenCalled();
  });
});
