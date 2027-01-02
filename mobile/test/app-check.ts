/**
 * Does the app start with these web files, and does it restart at the right
 * moment? In headless Chrome, with a stand-in for the phone's updater and made-up
 * server answers. The deploy runs it before each release, as the server gives
 * its files to every phone (info/mobile-apps.md, part 2):
 *
 *   bun mobile/test/app-check.ts [folder for screenshots]
 *
 * It reads mobile/dist. Its exit code: 0 good; 1 the build is bad; 3 no verdict,
 * so run it again. A step that takes too long is no verdict: this computer may be
 * busy. If it gives none again and again, look at the screenshots.
 *
 * It knows only Chrome. Real phones: updates.ts and ios-ui-test.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import {
  UPDATE_NEEDED,
  UPDATE_NEEDED_CLOSE_CODE,
  UPDATE_NEEDED_EVENT,
  type AppBuild,
} from "../../shared/contracts/app-build.ts";
import { coveredAt } from "./covered.ts";
import { madeUpAnswer, STRANGERS_BOT } from "./made-up-api.ts";
import { makeLoginServer } from "./made-up-login.ts";

const DIST = join(import.meta.dirname, "../dist");
const pictures = process.argv[2];
const own = JSON.parse(
  readFileSync(join(DIST, "build.json"), "utf8"),
) as AppBuild;
/** The page of an Android app. */
const APP = "https://localhost";
const SERVER = "https://wallgame.io";
const STEP_MS = 30_000;
/** An iPhone's clock and home bar (iPhone 16, in the page's own pixels). */
const EDGES = { top: 59, bottom: 34 };
/** How long a wrong restart gets to show itself. */
const WATCH_MS = 1500;
/** The server's answer to the end of an invite, on a phone's network. */
const ABORT_MS = 500;

class BadBuild extends Error {}

/** As "App.minimizeApp": two plugins can have a method of the same name. */
type PluginCall = `${string}.${string}`;

/**
 * The phone's plugins. They note each call and change nothing, but for "Login": that
 * one keeps a token, as the phone does.
 */
const phone = (running: { id: string }) => {
  const calls: PluginCall[] = [];
  const TOKEN = "the phone's own token";
  const login: Record<string, (options: Record<string, string>) => unknown> = {
    open: ({ url }) => Object.assign(window, { signInWindow: url }),
    readToken: () => {
      // A phone that was started and not unlocked yet.
      const fails = Number(sessionStorage.getItem("failing reads"));
      if (fails > 0) {
        sessionStorage.setItem("failing reads", String(fails - 1));
        throw new Error("the phone is locked");
      }
      return { token: localStorage.getItem(TOKEN) ?? undefined };
    },
    storeToken: ({ token }) => localStorage.setItem(TOKEN, token),
    deleteToken: () => localStorage.removeItem(TOKEN),
  };
  const answers: Record<string, unknown> = {
    current: {
      bundle: { id: "running", version: running.id, status: "success" },
      native: "1.0",
    },
    getFailedUpdate: null,
    list: { bundles: [] },
    download: { id: "loaded" },
  };
  Object.assign(window, {
    pluginCalls: calls,
    // The browser's own: Playwright's stand-in does not ask the page's policy.
    BrowserSocket: WebSocket,
    Capacitor: {
      getPlatform: () => "android",
      nativePromise: async (
        plugin: string,
        method: string,
        options: Record<string, string>,
      ) => {
        calls.push(`${plugin}.${method}`);
        if (plugin === "Login") return login[method](options);
        return Promise.resolve(answers[method]);
      },
      nativeCallback: (
        plugin: string,
        _: string,
        { eventName }: { eventName: string },
        listener: (event: { canGoBack?: boolean; url?: string }) => void,
      ) => {
        if (plugin === "Login" && eventName === "returned")
          Object.assign(window, {
            returnFromSignIn: (url: string) => listener({ url }),
          });
        if (plugin === "App" && eventName === "backButton")
          Object.assign(window, {
            pressBack: () => listener({ canGoBack: true }),
          });
      },
    },
  });
};

interface Server {
  /** After a deploy the server has another build and refuses this one. */
  isNew: boolean;
  /** Before that: it has the puzzles, or there is no server. */
  hasPuzzles: boolean;
  /** The phone is in airplane mode: openApp's `setOffline`. */
  isOffline?: boolean;
  /** build.json gives its answer only when the test says so. */
  answers: Promise<void>;
}

const openApp = async (browser: Browser, server: Server) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 780 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(STEP_MS);
  const faults: string[] = [];
  const songs = { count: 0 };
  const sockets: string[] = [];
  const tickets: (string | null)[] = [];
  const asked: string[] = [];
  const logins = makeLoginServer();
  page.on("pageerror", (error) => faults.push(String(error)));
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy"))
      faults.push(message.text());
  });
  await page.addInitScript(phone, { id: own.id });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const name = decodeURIComponent(url.pathname.slice(1));
    if (url.origin === APP) {
      if (name.startsWith("audio/songs/")) songs.count += 1;
      const isPage = !/\.\w+$/.test(name);
      const file = own.files.find(
        (one) => one.name === (isPage ? "index.html" : name),
      );
      if (!file) {
        if (/^assets\/|^app-start|^audio\/songs\//.test(name))
          faults.push(`a missing file: ${name}`);
        return route.fulfill({ status: 404, body: "" });
      }
      return route.fulfill({ path: join(DIST, file.name) });
    }
    if (url.origin !== SERVER) {
      faults.push(`a request to ${url.origin}`);
      return route.abort();
    }
    if (server.isOffline) return route.abort("internetdisconnected");
    const json = (status: number, body: unknown) =>
      route.fulfill({
        status,
        headers: {
          "access-control-allow-origin": APP,
          // "*" would not cover the first one.
          "access-control-allow-headers":
            "Authorization, Content-Type, X-App-Build",
        },
        contentType: "application/json",
        body: status === 204 ? "" : JSON.stringify(body),
      });
    if (name === "app/build.json") {
      await server.answers;
      return json(200, server.isNew ? { ...own, id: "new" } : own);
    }
    if (route.request().method() === "OPTIONS") return json(204, "");
    asked.push(`/${name}`);
    if (name.endsWith("/abort"))
      await new Promise((done) => setTimeout(done, ABORT_MS));
    const headers = await route.request().allHeaders();
    const answerOfLogin = () =>
      logins.answer(
        `/${name}`,
        headers.authorization,
        route.request().postData(),
      );
    // Open to an app with any build (server/app-build.ts).
    if (name === "api/me" || name.startsWith("api/app/")) {
      const { status, body } = answerOfLogin()!;
      return json(status, body);
    }
    if (headers["x-app-build"] !== own.id)
      faults.push(`/${name} was asked without the build's id`);
    if (server.isNew)
      return json(409, {
        code: UPDATE_NEEDED,
        error: "This needs the new version of the app.",
      });
    const mine = answerOfLogin();
    if (mine) return json(mine.status, mine.body);
    const answer = server.hasPuzzles && madeUpAnswer(`/${name}`);
    return answer ? json(200, answer) : json(503, {});
  });
  await page.routeWebSocket(/.*/, async (socket) => {
    if (!socket.url().includes(`build=${own.id}`))
      faults.push(`${socket.url()} does not name the build`);
    const url = new URL(socket.url());
    sockets.push(url.pathname);
    tickets.push(url.searchParams.get("ticket"));
    if (server.isNew) await socket.close({ code: UPDATE_NEEDED_CLOSE_CODE });
  });

  const returnFromSignIn = async (answer: string) => {
    await page.waitForFunction(() => "returnFromSignIn" in window);
    await page.evaluate(
      (url) =>
        (
          window as unknown as { returnFromSignIn: (url: string) => void }
        ).returnFromSignIn(url),
      `${SERVER}/app/auth?${answer}`,
    );
  };
  const calls = () =>
    page.evaluate(
      () => (window as unknown as { pluginCalls: PluginCall[] }).pluginCalls,
    );
  return {
    page,
    songs,
    sockets,
    tickets,
    asked,
    logins,
    /**
     * The person taps `button` and does all in the phone's sign-in window. Returns
     * the address that the window opened.
     */
    signIn: async (button: string, answer?: string) => {
      const began = async () =>
        page.evaluate(
          () => (window as unknown as { signInWindow?: string }).signInWindow,
        );
      await page.getByRole("link", { name: button, exact: true }).click();
      await page.waitForFunction(() => "signInWindow" in window);
      const opened = new URL((await began())!);
      const challenge = opened.searchParams.get("challenge") ?? "";
      const code = logins.codeFor(challenge);
      await returnFromSignIn(answer ?? `code=${code}`);
      return opened;
    },
    returnFromSignIn: (answer: string) => returnFromSignIn(answer),
    /** Waits for the call. A fault of the page in that time is a bad build. */
    called: async (method: PluginCall) => {
      const end = Date.now() + STEP_MS;
      while (!(await calls()).includes(method)) {
        if (faults.length > 0) throw new BadBuild(faults.join("; "));
        if (Date.now() > end) throw new Error(`no call of ${method}`);
        await page.waitForTimeout(100);
      }
    },
    mustNotCall: async (method: PluginCall) => {
      await page.waitForTimeout(WATCH_MS);
      if ((await calls()).includes(method))
        throw new BadBuild(`${method} was called`);
    },
    /** What a refused request sends, while the board needs no server. */
    refuse: () =>
      page.evaluate(
        (type) =>
          window.dispatchEvent(
            new CustomEvent(type, { detail: { wanted: true } }),
          ),
        UPDATE_NEEDED_EVENT,
      ),
    picture: async (name: string) => {
      if (pictures)
        await page.screenshot({ path: join(pictures, `${name}.png`) });
    },
    /** The test caused this fault itself. */
    forgive: (part: string) => {
      faults.splice(
        0,
        Infinity,
        ...faults.filter((fault) => !fault.includes(part)),
      );
    },
    check: () => {
      if (faults.length > 0) throw new BadBuild(faults.join("; "));
    },
    /** Android's back button. */
    pressBack: async () => {
      await page.waitForFunction(() => "pressBack" in window);
      await page.evaluate(() =>
        (window as unknown as { pressBack: () => void }).pressBack(),
      );
    },
    calls,
    /**
     * Not Playwright's own setOffline: a page that opens after it says "online"
     * (Chrome, 2027-01-01).
     */
    setOffline: async (isOffline: boolean) => {
      server.isOffline = isOffline;
      const tell = (isOnline: boolean) => {
        Object.defineProperty(navigator, "onLine", {
          configurable: true,
          get: () => isOnline,
        });
        window.dispatchEvent(new Event(isOnline ? "online" : "offline"));
      };
      await page.addInitScript(tell, !isOffline);
      await page.evaluate(tell, !isOffline);
    },
    close: () => context.close(),
  };
};
type App = Awaited<ReturnType<typeof openApp>>;

const board = (page: Page) =>
  page.locator("[data-board-coordinate], [data-cell], [role=grid]").first();
const waiting = (page: Page) => page.getByText("Getting the new version...");
/** The page works by now, so a bar that does not come is the build's fault. */
const mustShowBar = (page: Page) =>
  waiting(page)
    .waitFor()
    .catch(() => {
      throw new BadBuild("the player does not see that an update comes");
    });

/** The made-up server answers at once, so a guest's page is the build's fault. */
const mustBeLoggedIn = (page: Page) =>
  page
    .getByRole("heading", { name: "Profile — Emmy" })
    .waitFor()
    .catch(() => {
      throw new BadBuild("the player is not logged in");
    });

const mustBeGuest = (page: Page) =>
  page
    .getByRole("link", { name: "Log in", exact: true })
    .waitFor()
    .catch(() => {
      throw new BadBuild("the player is still logged in");
    });

/** Opens a page with a board in use; the server's new build is not known yet. */
const holds = (open: (page: Page) => Promise<unknown>, hasPuzzles = false) => {
  const answers = Promise.withResolvers<void>();
  return {
    server: { isNew: false, hasPuzzles, answers: answers.promise },
    run: async (app: App, server: Server) => {
      await open(app.page);
      server.isNew = true;
      answers.resolve();
      await app.refuse();
      await app.called("CapacitorUpdater.download");
      await app.mustNotCall("CapacitorUpdater.set");
      if (await waiting(app.page).isVisible())
        throw new BadBuild("the bar covers a board in use");
      // The router listens to this: the player goes to another page of the app.
      await app.page.evaluate(() => history.pushState({}, "", "/about"));
      await app.called("CapacitorUpdater.set");
    },
  };
};

/** Longer than the lobby waits before it connects again (2 s). */
const RECONNECT_MS = 3000;

/** Opens a page that the server refuses. It must restart by itself. */
const isRefused = (path: string, socket?: string) => ({
  server: { isNew: true, hasPuzzles: false, answers: Promise.resolve() },
  run: async (app: App) => {
    await app.page.goto(APP + path);
    await app.called("CapacitorUpdater.set");
    // Such a page would wait for its restart for ever, without the bar.
    await mustShowBar(app.page);
    await app.page.waitForTimeout(RECONNECT_MS);
    if (app.sockets.join() !== (socket ?? ""))
      throw new BadBuild(`sockets after the refusal: ${app.sockets.join()}`);
    if (await app.page.locator("html[data-app-hold]").count())
      throw new BadBuild("a refused page says that it holds a game");
    // The page of a refused game has an empty board.
    if (await app.page.getByAltText("pawn").count())
      throw new BadBuild("a refused game became a local game");
    const note = await app.page.evaluate(() =>
      localStorage.getItem("wall-game-app-return-to"),
    );
    if (!note?.includes(`"page":"${path}"`))
      throw new BadBuild(`the page to return to is ${note}`);
  },
});

/**
 * What a player reads or taps must not lie under the clock, and at the end of the
 * page not under the home bar.
 */
const mustStayClear = async (app: App, name: string) => {
  await app.page.waitForTimeout(600); // The menu and the drawer slide in.
  await app.picture(`edges ${name}`);
  const covered = await coveredAt(app.page, EDGES);
  for (const [edge, names] of Object.entries(covered))
    if (names.length > 0)
      throw new BadBuild(`${name}, covered ${edge}: ${names.join(", ")}`);
};

const startLocalGame = async (page: Page) => {
  await page.goto(`${APP}/`);
  await page.getByText("Find Others").click();
  await page.getByText("Play Locally").click();
  await page.getByText("Start game").click();
  await board(page).waitFor();
};

/** A player without a network reaches the campaign and plays. */
const PLANE_MS = 1800; // The page waits 2 s for a server that is silent.
const inPlane = (
  knowsPlayer: boolean,
  start: (app: App) => Promise<unknown>,
) => ({
  server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
  run: async (app: App) => {
    const { page } = app;
    await start(app);
    const puzzles = page
      .getByText("Puzzles", { exact: true })
      .filter({ visible: true });
    await puzzles.waitFor();
    await puzzles.click();
    const campaign = page.getByRole("heading", { name: "Campaign" });
    const tapped = Date.now();
    await campaign.waitFor();
    const took = Date.now() - tapped;
    if (took > PLANE_MS) throw new Error(`the campaign came after ${took} ms`);
    console.log(`    (the campaign came after ${took} ms)`);
    if (!knowsPlayer && (await page.getByText("Log in to save").count()))
      throw new BadBuild("nobody knows if this player is logged in");
    await page.getByText("Could not load the puzzles").waitFor();
    await app.picture(`the campaign in a plane`);
    await app.setOffline(false);
    // The network is back, and nobody has tapped.
    await page.getByRole("button", { name: "Solve" }).first().waitFor();
    await app.setOffline(true);
    await page.getByRole("button", { name: "Play" }).first().click();
    await board(page).waitFor();
  },
});

const boardAt = (path: string) => async (page: Page) => {
  await page.goto(APP + path);
  await board(page).waitFor();
};

const CASES: Record<
  string,
  { server: Server; run: (app: App, server: Server) => Promise<void> }
> = {
  "the app starts and says ready": {
    server: { isNew: false, hasPuzzles: false, answers: Promise.resolve() },
    run: async (app) => {
      await app.page.goto(`${APP}/`);
      await app.called("CapacitorUpdater.notifyAppReady");
      await app.mustNotCall("CapacitorUpdater.download");
    },
  },
  "a local game": holds(startLocalGame),
  "no chat in the app": {
    server: { isNew: false, hasPuzzles: false, answers: Promise.resolve() },
    run: async ({ page }) => {
      await startLocalGame(page);
      const mustHaveNoChat = async (screen: string) => {
        if (await page.getByRole("button", { name: /chat/i }).count())
          throw new BadBuild(`a chat on a ${screen}`);
      };
      await page.getByRole("button", { name: "Settings" }).waitFor();
      await mustHaveNoChat("phone");
      await page.setViewportSize({ width: 1194, height: 834 });
      await page.getByRole("button", { name: "Moves" }).waitFor();
      await mustHaveNoChat("tablet");
    },
  },
  "the back button, the share sheet and the screen": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      const must = (isTrue: boolean, what: string) => {
        if (!isTrue) throw new BadBuild(what);
      };
      const used = () =>
        page.evaluate(() => document.documentElement.dataset.appUse);

      await page.goto(`${APP}/`);
      await page.getByRole("button", { name: "Open menu" }).click();
      const menu = page.getByRole("dialog");
      await menu.waitFor();
      await app.pressBack();
      await menu.waitFor({ state: "detached" });
      must(
        !(await app.calls()).includes("App.minimizeApp"),
        "back left the menu",
      );
      await app.pressBack();
      await app.called("App.minimizeApp");

      await startLocalGame(page);
      await app.called("KeepAwake.keepAwake");
      await app.pressBack();
      await page.getByText("Press back again to leave").first().waitFor();
      await app.picture("press back again");
      must((await used()) === "board", "one press left the game");
      await app.pressBack();
      await page.getByText("Play vs AI").first().waitFor();
      await app.called("KeepAwake.allowSleep");

      await startLocalGame(page);
      await page.getByRole("button", { name: "Resign" }).click();
      await page.getByRole("button", { name: "Resign" }).last().click();
      await page.getByText("Game aborted").first().waitFor();
      must((await used()) === undefined, "a finished game is still in use");
      await app.pressBack();
      await page.getByText("Play vs AI").first().waitFor();

      await page.goto(`${APP}/puzzles`);
      await page
        .getByRole("button", { name: /^Share 1/ })
        .first()
        .click();
      await app.called("Share.share");
    },
  },
  "the back button while an invite waits": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      const invite = page
        .getByRole("dialog")
        .filter({ hasText: "Waiting for players" });
      await page.goto(`${APP}/`);
      await page.getByText("Invite Friend").first().click();
      await page.getByRole("button", { name: "Create game" }).click();
      await invite.waitFor();
      await app.picture("an invite waits");
      const tooWide = await invite.evaluate((window) =>
        [window, ...window.querySelectorAll("[data-slot=card]")].flatMap(
          (box) => {
            const { right } = box.getBoundingClientRect();
            return [...box.querySelectorAll("*")]
              .filter((part) => part.getBoundingClientRect().right > right)
              .map((part) => part.ariaLabel ?? part.textContent);
          },
        ),
      );
      if (tooWide.length > 0)
        throw new BadBuild(`wider than its box: ${tooWide.join(" | ")}`);
      // The server's socket says nothing, as on a bad network.
      await app.pressBack();
      await page.getByText("Press back again to leave").first().waitFor();
      if (!(await invite.isVisible()))
        throw new BadBuild("one press ended the invite");
      await app.pressBack();
      await invite.waitFor({ state: "detached" });
      await page.waitForURL(`${APP}/play`);
      if (!app.asked.includes("/api/games/invite/abort"))
        throw new BadBuild("the server does not know that the invite ended");
      await app.mustNotCall("App.minimizeApp");

      // An open list closes, and the page stays.
      await page.goto(`${APP}/settings`);
      const list = page.getByRole("listbox");
      await page.getByRole("combobox").first().click();
      await list.waitFor();
      await app.pressBack();
      await list.waitFor({ state: "detached" });
      await app.mustNotCall("App.minimizeApp");
      if (new URL(page.url()).pathname !== "/settings")
        throw new BadBuild("back in a list left the page");
    },
  },
  "the campaign, when the network goes away": inPlane(true, async (app) => {
    await app.page.goto(`${APP}/`);
    await app.page.getByText("Play vs AI").first().waitFor();
    await app.setOffline(true);
  }),
  "the campaign, when the app starts in a plane": inPlane(
    false,
    async (app) => {
      await app.setOffline(true);
      await app.page.goto(`${APP}/`);
    },
  ),
  "the page's policy refuses a foreign script and no socket of ours": {
    server: { isNew: false, hasPuzzles: false, answers: Promise.resolve() },
    run: async (app) => {
      await app.page.goto(`${APP}/`);
      await app.called("CapacitorUpdater.notifyAppReady");
      const refused = await app.page.evaluate(
        (socket) =>
          new Promise<string>((done) => {
            const addresses: string[] = [];
            document.addEventListener("securitypolicyviolation", (event) =>
              addresses.push(event.blockedURI),
            );
            const { BrowserSocket } = window as unknown as {
              BrowserSocket: typeof WebSocket;
            };
            new BrowserSocket(socket);
            const script = document.createElement("script");
            script.src = "https://example.com/bad.js";
            script.onload = script.onerror = () =>
              setTimeout(() => done(addresses.join()), 500);
            document.head.append(script);
          }),
        `${SERVER.replace(/^http/, "ws")}/ws/lobby`,
      );
      if (refused !== "https://example.com/bad.js")
        throw new BadBuild(`the page's policy refused ${refused || "nothing"}`);
      app.forgive("example.com/bad.js");
    },
  },
  "nothing lies under the clock or the home bar": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      const chrome = await page.context().newCDPSession(page);
      await chrome.send("Emulation.setSafeAreaInsetsOverride", {
        insets: EDGES,
      });
      const press = (name: string) =>
        page.getByRole("button", { name, exact: true }).click();
      await page.goto(`${APP}/`);
      await page.getByText("Play vs AI").first().waitFor();
      await mustStayClear(app, "home");
      await press("Open menu");
      await mustStayClear(app, "menu");
      await page.goto(`${APP}/about`);
      await page.getByRole("heading").first().waitFor();
      await mustStayClear(app, "about");
      await startLocalGame(page);
      await mustStayClear(app, "game");
      await press("Settings");
      await mustStayClear(app, "game settings");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.getByRole("button", { name: /help/i }).click();
      await mustStayClear(app, "game help");
    },
  },
  "a player logs in, plays and logs out": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      const must = (isTrue: boolean, what: string) => {
        if (!isTrue) throw new BadBuild(what);
      };
      const playerIsIn = () => mustBeLoggedIn(page);
      const count = (path: string) =>
        app.asked.filter((one) => one === path).length;

      await page.goto(`${APP}/profile`);
      await page.getByText("By continuing, you accept our").waitFor();
      await app.picture("log in");
      const opened = await app.signIn("Sign up");
      must(
        opened.origin + opened.pathname === `${SERVER}/api/app/login` &&
          opened.searchParams.get("action") === "register" &&
          /^[\w-]{43}$/.test(opened.searchParams.get("challenge") ?? ""),
        `the sign-in window opened ${opened}`,
      );
      await playerIsIn();
      await app.picture("logged in");
      must(new URL(page.url()).pathname === "/profile", "it came back wrong");
      await page.reload();
      await playerIsIn();
      await page.waitForTimeout(WATCH_MS);
      must(
        count("/api/me/guest-games") === 1,
        `guest games were sent ${count("/api/me/guest-games")} times`,
      );

      await page.goto(`${APP}/game/invite`);
      const socketAt = () => app.sockets.indexOf("/ws/games/invite");
      for (const end = Date.now() + STEP_MS; socketAt() < 0; ) {
        if (Date.now() > end) throw new Error("the game opened no socket");
        await page.waitForTimeout(100);
      }
      const place = socketAt();
      must(
        app.logins.takeTicket(app.tickets[place]),
        "the game's socket had no good ticket",
      );

      await page.goto(`${APP}/profile`);
      await page.getByRole("button", { name: "Log out" }).click();
      await page.waitForURL(`${APP}/`);
      must(app.logins.openLogins() === 0, "the server keeps the login");
      await page.goto(`${APP}/profile`);
      await mustBeGuest(page);
      await app.mustNotCall("App.minimizeApp");
    },
  },
  "a login that does not finish, or is not ours": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      const sorry = page
        .getByText("Login did not finish. Please try again.")
        .first();
      await page.goto(`${APP}/profile`);
      // Somebody's link, while this app has begun nothing.
      await app.returnFromSignIn(`code=${app.logins.codeFor("x")}`);
      await page.waitForTimeout(WATCH_MS);
      if (app.asked.includes("/api/app/session"))
        throw new BadBuild("the app took a code that it did not ask for");
      if (await sorry.isVisible())
        throw new BadBuild("a foreign link shows a message");
      await app.signIn("Log in", "error=failed");
      await sorry.waitFor();
      await app.picture("login did not finish");
      await page.reload();
      await app.signIn("Log in", `code=${app.logins.codeFor("x")}`);
      await sorry.waitFor();
      await page.reload();
      await app.signIn("Log in", "error=deleted");
      await page.waitForURL(`${APP}/profile?deleted=wait`);
      await page.getByText("Your account is deleted").first().waitFor();
    },
  },
  "a phone that is locked, and a login that has ended": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      const playerIsIn = () => mustBeLoggedIn(page);
      await page.goto(`${APP}/profile`);
      await app.signIn("Log in");
      await playerIsIn();
      await page.evaluate(() => sessionStorage.setItem("failing reads", "2"));
      await page.reload();
      // Never as a guest in between: that page would have a "Log in".
      await playerIsIn();
      if (
        (await page.evaluate(() => sessionStorage.getItem("failing reads"))) !==
        "0"
      )
        throw new Error("the phone was not asked again");

      app.logins.endEachLogin();
      await page.reload();
      await page
        .getByText("You are logged out. Please log in again.")
        .first()
        .waitFor();
      await app.picture("logged out by the server");
      await mustBeGuest(page);
      await app.signIn("Log in");
      await playerIsIn();

      const press = (name: string) =>
        page.getByRole("button", { name, exact: true }).last().click();
      await press("Delete account");
      await page.getByText("Delete your account?").waitFor();
      await press("Delete account");
      await page.waitForURL(`${APP}/profile?deleted=done`);
      await page.getByText("Your account is deleted").waitFor();
      await page.waitForTimeout(WATCH_MS);
      if (await page.getByText("You are logged out").count())
        throw new BadBuild(
          "a deleted account gets the message of a lost login",
        );
    },
  },
  "a report of a name without a network says so": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      await page.goto(`${APP}/ranking`);
      await page
        .getByRole("button", { name: "Report or block Ada" })
        .first()
        .click();
      await app.setOffline(true);
      await page.getByRole("button", { name: "Report this name" }).click();
      await page
        .getByText("Your report was not sent. Please try again.")
        .waitFor({ timeout: 5000 })
        .catch(() => {
          throw new BadBuild("nobody says that the report was not sent");
        });
      await app.picture("a report without a network");
      await app.setOffline(false);
      await page.waitForTimeout(WATCH_MS);
      if (app.asked.includes("/api/names/report"))
        throw new BadBuild("the report went out by itself later");
    },
  },
  "the authored line of a puzzle": holds(
    boardAt("/puzzles/1?play=authored"),
    true,
  ),
  "a campaign level": holds(boardAt("/solo-campaign/1")),
  "the study board": holds(boardAt("/study-board")),
  "an invite to a game": isRefused("/game/abc"),
  "a link to a puzzle": isRefused("/puzzles/3"),
  "the live games, which have only a socket": isRefused(
    "/live-games",
    "/ws/live-games",
  ),
  "the page to find others, with the lobby": isRefused("/play", "/ws/lobby"),
  "no name that a stranger gave to a bot": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app) => {
      const { page } = app;
      const lists = ["/api/bots?", "/api/bots/recommended?"].map((path) =>
        page.waitForResponse((answer) => answer.url().includes(path)),
      );
      await page.goto(`${APP}/play`);
      await page.getByText("Play vs AI").first().click();
      await Promise.all(lists);
      await page.getByText("PuzzleBot").first().waitFor();
      await page.waitForTimeout(WATCH_MS);
      if (await page.getByText(STRANGERS_BOT).count())
        throw new BadBuild("the app shows the name of a stranger's bot");
    },
  },
  "Play on a puzzle": {
    server: { isNew: false, hasPuzzles: true, answers: Promise.resolve() },
    run: async (app, server) => {
      await app.page.goto(`${APP}/puzzles/1`);
      const play = app.page.getByRole("button", { name: "Play", exact: true });
      await play.waitFor();
      server.isNew = true;
      await play.click();
      await mustShowBar(app.page);
      await app.called("CapacitorUpdater.set");
    },
  },
};

const runCase = async (browser: Browser, name: string) => {
  const { server, run } = CASES[name];
  const app = await openApp(browser, server);
  try {
    await run(app, server);
    app.check();
    if (name === "a local game" && app.songs.count > 8)
      throw new BadBuild(`${app.songs.count} requests for songs`);
    await app.picture(name);
    return { name, verdict: "good" };
  } catch (error) {
    await app.picture(`${name} FAILED`).catch(() => undefined);
    // Any other error is the check's own, or a time-out.
    let verdict = error instanceof BadBuild ? "bad" : "no verdict";
    let reason = String(error);
    // A page with a fault is bad, also when the fault showed as a time-out.
    try {
      app.check();
    } catch (fault) {
      [verdict, reason] = ["bad", String(fault)];
    }
    return { name, verdict, reason };
  } finally {
    await app.close();
  }
};

const main = async () => {
  const browser = await chromium
    .launch({
      channel: "chrome",
      // The test gives each answer itself: nothing may reach a real server.
      args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
    })
    .catch((error: unknown) => {
      console.log(`NO VERDICT: Chrome did not start: ${String(error)}`);
      process.exit(3);
    });
  const results = await Promise.all(
    Object.keys(CASES).map((name) => runCase(browser, name)),
  );
  await browser.close();
  for (const { name, verdict, reason } of results)
    console.log(`${verdict}: ${name}${reason ? `: ${reason}` : ""}`);
  const verdicts = results.map(({ verdict }) => verdict);
  if (verdicts.includes("bad")) {
    console.log(`BAD BUILD ${own.id}`);
    process.exit(1);
  }
  if (verdicts.includes("no verdict")) {
    console.log("NO VERDICT: a step took too long. Run it again.");
    process.exit(3);
  }
  console.log(`GOOD ${own.id}`);
};
await main();
