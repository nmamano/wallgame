/**
 * The one place for our server's address (frontend/src/lib/site-origin.ts): the
 * page's own address on the site, and the tag's in the phone app.
 */
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";
import { authHref } from "../frontend/src/lib/auth-links";
import { siteOrigin, siteSocketUrl } from "../frontend/src/lib/site-origin";

const globals = globalThis as { window?: unknown; document?: unknown };
const before = { window: globals.window, document: globals.document };
afterEach(() => {
  Object.assign(globals, before);
});

const openPage = (origin: string, tag?: string) => {
  globals.window = { location: { origin, pathname: "/play", search: "" } };
  globals.document = {
    querySelector: (selector: string) =>
      tag && selector === 'meta[name="wall-game-server"]'
        ? { content: tag }
        : null,
  };
};

test("the site uses its own address", () => {
  openPage("https://wallgame.io");
  expect(siteOrigin()).toBe("https://wallgame.io");
  expect(siteSocketUrl("/ws/lobby")).toBe("wss://wallgame.io/ws/lobby");
  expect(authHref("login")).toBe(
    "https://wallgame.io/api/login?return=%2Fplay",
  );
});

test("a development page has a socket without encryption", () => {
  openPage("http://localhost:5173");
  expect(siteSocketUrl("/ws/games/g1", { token: "a&b" })).toBe(
    "ws://localhost:5173/ws/games/g1?token=a%26b",
  );
});

test("a broken game id stays in the path of the socket's address", () => {
  openPage("https://wallgame.io");
  expect(siteSocketUrl("/ws/games/a#b?c", { token: "t" })).toBe(
    "wss://wallgame.io/ws/games/a%23b%3Fc?token=t",
  );
});

test.each(["capacitor://localhost", "https://localhost"])(
  "the app (%s) uses the server's address",
  (page) => {
    openPage(page, "https://wallgame.io");
    expect(siteOrigin()).toBe("https://wallgame.io");
    expect(siteSocketUrl("/ws/live-games")).toBe(
      "wss://wallgame.io/ws/live-games",
    );
  },
);

test("the app build writes the tag that the site's code reads", () => {
  const build = readFileSync(
    new URL("../mobile/build-app.ts", import.meta.url),
    "utf8",
  );
  expect(build).toContain('<meta name="wall-game-server" content="');
  expect(build).toContain('<meta name="wall-game-build" content="');
});

/** The files that need the page's own address, and why. */
const OWN_ADDRESS: Record<string, string> = {
  "lib/site-origin.ts": "the one place",
  "main.tsx": "the page counts: which links stay on the page",
};
/**
 * Reads the page's own address (setting location.href is fine), or starts a
 * server address with a string. It does not see `const { origin } = location`,
 * a "/ws" string in a constant, or fetch("api/x") without the slash.
 */
const BUILDS_AN_ADDRESS =
  /location\.(origin|host|href)\b(?!\s*=[^=])|["'`]\/api\b|new (WebSocket|EventSource)\(\s*["'`]|hc<\w+>\(\s*["'`]|document\.(baseURI|URL)\b/;

test.each([
  'const u = "/api/x"; fetch(u)',
  "href={`/api/login`}",
  'location.href = "/api/login"',
  "share(window.location.href)",
  "if (location.href === before) return",
  'new WebSocket("/ws/lobby")',
  'hc<ApiRoutes>("/")',
])("the rule catches %s", (code) => {
  expect(code).toMatch(BUILDS_AN_ADDRESS);
});

test("the rule lets the page go to a link", () => {
  expect('window.location.href = authHref("login")').not.toMatch(
    BUILDS_AN_ADDRESS,
  );
});

test("no other file of the site builds a server address", async () => {
  const root = new URL("../frontend/src/", import.meta.url).pathname;
  const found: string[] = [];
  for await (const file of new Glob("**/*.{ts,tsx}").scan(root)) {
    if (file.includes(".test.") || file in OWN_ADDRESS) continue;
    if (BUILDS_AN_ADDRESS.test(readFileSync(root + file, "utf8")))
      found.push(file);
  }
  expect(found).toEqual([]);
});

// It names the app's build, and hears when the server refuses that build.
test("one file opens all sockets to our server", async () => {
  const root = new URL("../frontend/src/", import.meta.url).pathname;
  const found: string[] = [];
  for await (const file of new Glob("**/*.{ts,tsx}").scan(root))
    if (
      !file.includes(".test.") &&
      readFileSync(root + file, "utf8").includes("new WebSocket(")
    )
      found.push(file);
  expect(found).toEqual(["lib/site-socket.ts"]);
});
