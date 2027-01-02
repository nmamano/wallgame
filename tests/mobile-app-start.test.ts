/**
 * What the phone app's start script decides (mobile/web/app-start.ts), with a
 * stand-in for the updater. The proof on real phones is mobile/test/updates.ts;
 * here are the cases that a phone shows only by luck.
 */
import { afterEach, describe, expect, test } from "bun:test";

interface Bundle {
  id: string;
  version: string;
  status: string;
}
const GOOD: Bundle = { id: "good", version: "g1", status: "success" };
const APPS = {
  ios: { oldest: "1.0", store: "https://apple.test" },
  android: { oldest: "1.0", store: "https://google.test" },
};
const NEW_BUILD = {
  id: "n1",
  files: [{ name: "a.js", hash: "0" }],
  apps: APPS,
};
const OWN_BUILD = { ...NEW_BUILD, id: GOOD.version };
const gives = (build: unknown) => () => Promise.resolve(Response.json(build));

const ON_TRIAL = "wall-game-app-build-on-trial";
const REPORTED = "wall-game-app-reported-build";
const RETURN_TO = "wall-game-app-return-to";

const realTimeout = globalThis.setTimeout;
const never = <T>() => Promise.withResolvers<T>().promise;

/** An element, as far as the script's bar needs one. */
class FakeElement {
  id = "";
  style = {};
  textContent = "";
  onclick?: () => void;
  children: (FakeElement | string)[] = [];
  isShown = false;
  replaceChildren(...children: (FakeElement | string)[]) {
    this.children = children;
  }
  remove() {
    this.isShown = false;
  }
}

/** What the phone remembers from one start to the next. */
let memory = new Map<string, string>();

interface Options {
  running?: Bundle;
  others?: Bundle[];
  page?: string;
  /** The page holds a game (frontend/src/lib/app-update.ts). */
  holds?: boolean;
  server?: (url: URL) => Promise<Response>;
  appVersion?: string;
  losesFirstAnswer?: boolean;
  storageFault?: boolean;
  /** Calls that the updater refuses. */
  refuses?: string[];
  /** The build that the updater names as the one that did not start. */
  failed?: string;
  remembers?: Record<string, string>;
  drawnAfterMs?: number;
  /** How many times faster the script's own waits end. */
  speed?: number;
}

let run = 0;
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/**
 * Starts the script on a stand-in for the phone. `calls` are the calls to the
 * updater, but for `current`, and the page that it opens.
 */
const launch = async ({
  running = GOOD,
  others = [],
  page = "/",
  holds = false,
  server = gives(NEW_BUILD),
  appVersion = "1.0",
  losesFirstAnswer = false,
  storageFault = false,
  refuses = [],
  failed,
  remembers = {},
  drawnAfterMs = 20,
  speed = 4,
}: Options = {}) => {
  const calls: string[] = [];
  const asked: URL[] = [];
  const askedAt: number[] = [];
  const downloads: unknown[] = [];
  memory = new Map(Object.entries(remembers));
  let count = 0;
  const dataset: { firstScreen?: string; appHold?: string } = {};
  if (holds) dataset.appHold = "";
  const location = {
    pathname: page,
    search: "",
    hash: "",
    replace: (to: string) => calls.push(`open ${to}`),
  };
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  const shown: FakeElement[] = [];
  realTimeout(() => (dataset.firstScreen = "drawn"), drawnAfterMs);
  const answers: Record<string, unknown> = {
    current: { bundle: running, native: appVersion },
    getFailedUpdate: failed ? { bundle: { version: failed } } : null,
    list: { bundles: [running, ...others] },
    download: { id: "loaded" },
  };
  const tags: Record<string, string> = {
    'meta[name="wall-game-server"]': "https://server.test",
    'meta[name="wall-game-build"]': running.version,
  };
  Object.assign(globalThis, {
    setTimeout: (done: () => void, ms: number) => realTimeout(done, ms / speed),
    MutationObserver: class {
      observe() {
        return undefined;
      }
    },
    Capacitor: {
      getPlatform: () => "ios",
      nativePromise: (
        plugin: string,
        method: string,
        options: { id?: string },
      ) => {
        // tests/mobile-system-bars.test.ts looks at this one.
        if (plugin === "SystemBars") return Promise.resolve();
        if (method !== "current")
          calls.push(options.id ? `${method} ${options.id}` : method);
        if (method === "download") downloads.push(options);
        if (method === "set" && memory.get(ON_TRIAL) === undefined)
          calls.push("the phone does not know the build on trial");
        // Else a crash between the two leaves a good build "on trial".
        if (method === "notifyAppReady" && memory.has(ON_TRIAL))
          calls.push("still on trial");
        count += 1;
        if (losesFirstAnswer && count === 1) return never();
        if (refuses.includes(method))
          return Promise.reject(new Error(`${method} failed`));
        return Promise.resolve(answers[method]);
      },
    },
    document: {
      documentElement: { dataset, classList: { contains: () => false } },
      getElementById: () => ({ innerText: "Play vs AI" }),
      querySelector: (selector: string) => ({ content: tags[selector] }),
      createElement: () => new FakeElement(),
      body: {
        append: (element: FakeElement) => {
          element.isShown = true;
          if (!shown.includes(element)) shown.push(element);
        },
      },
    },
    location,
    window: {
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        (listeners[type] ??= []).push(listener),
      open: (url: string) => calls.push(`open ${url}`),
    },
    localStorage: {
      getItem: (key: string) => {
        // Stands for any fault in the script's own code.
        if (storageFault) throw new ReferenceError("a fault of the checker");
        return memory.get(key) ?? null;
      },
      setItem: (key: string, value: string) => memory.set(key, value),
      removeItem: (key: string) => memory.delete(key),
    },
    fetch: (url: string) => {
      asked.push(new URL(url));
      askedAt.push(Date.now());
      return server(new URL(url));
    },
  });
  run += 1;
  await import(`../mobile/web/app-start.ts?run=${run}`);
  const send = (type: string, detail?: unknown) =>
    listeners[type]?.forEach((listener) => listener({ detail }));
  const bar = () =>
    shown
      .filter(({ isShown }) => isShown)
      .flatMap(({ children }) => children)
      .map((child) =>
        typeof child === "string"
          ? child
          : child.onclick && `[${child.textContent}]`,
      )
      .filter(Boolean)
      .join(" ");
  stops.push(async () => {
    // A script that still waits would call into the next test.
    dataset.firstScreen = "drawn";
    delete dataset.appHold;
    await Bun.sleep(80);
  });
  return {
    calls,
    asked,
    askedAt,
    downloads,
    bar,
    dataset,
    location,
    refused: (wanted: boolean) => send("wall-game-update-needed", { wanted }),
    touch: () => send("pointerdown"),
    tap: (label: string) =>
      shown
        .flatMap(({ children }) => children)
        .find(
          (child) => typeof child !== "string" && child.textContent === label,
        ) as FakeElement | undefined,
  };
};
/** The calls of the first moments. */
const start = async (options: Options & { watchMs?: number } = {}) => {
  const { calls } = await launch(options);
  await Bun.sleep(options.watchMs ?? 200);
  return [...calls];
};
const READY = "notifyAppReady";

// The updater goes back to the last build that was ready. On 2026-12-25 an
// iPhone went back to the store's build: the running one had not reported yet.
test("a new build is loaded, and starts after the running one is ready", async () => {
  const calls = await start({
    running: { ...GOOD, status: "pending" },
    // Late, so that a busy computer has loaded the build by then.
    drawnAfterMs: 150,
    watchMs: 400,
  });
  expect(calls.slice(-2)).toEqual([READY, "set loaded"]);
  expect(calls.slice(0, -2)).toEqual(["getFailedUpdate", "list", "download"]);
});

test("the updater gets the address of each file, which never changes its form", async () => {
  const phone = await launch({});
  await Bun.sleep(200);
  expect(phone.downloads).toEqual([
    {
      url: "https://server.test/app/build.json",
      version: "n1",
      manifest: [
        {
          file_name: "a.js",
          file_hash: "0",
          download_url: "https://server.test/app/files/0/a.js",
        },
      ],
    },
  ]);
});

test.each(["success", "pending"])(
  "a running build (%s) that draws nothing still loads its repair",
  async (status) => {
    const calls = await start({
      running: { ...GOOD, status },
      drawnAfterMs: 60_000,
      speed: 100,
      watchMs: 350,
    });
    expect(calls).toEqual([
      "getFailedUpdate",
      "list",
      "download",
      "set loaded",
    ]);
  },
);

test("a build that did not start is offered, and does not load by itself", async () => {
  const phone = await launch({ remembers: { [ON_TRIAL]: NEW_BUILD.id } });
  await Bun.sleep(400);
  expect(phone.calls).toEqual(["getFailedUpdate", READY, "still on trial"]);
  expect(phone.bar()).toBe("Update failed [Try again] [Close]");
  expect(memory.get(ON_TRIAL)).toBe(NEW_BUILD.id);
});

// Else the store's next app, which starts without it, calls it a failed one.
test("a build that is ready is not on trial any more", async () => {
  const calls = await start({
    running: { id: "loaded", version: NEW_BUILD.id, status: "pending" },
    remembers: { [ON_TRIAL]: NEW_BUILD.id },
  });
  expect(memory.has(ON_TRIAL)).toBe(false);
  // And the note goes only after "ready": a close in between must keep it.
  expect(calls).toEqual(["getFailedUpdate", READY, "still on trial"]);
});

test("a build that waits on the phone starts without a download, and older ones go", async () => {
  const calls = await start({
    others: [
      { id: "old", version: "o1", status: "pending" },
      { id: "failed", version: "f1", status: "error" },
      { id: "waits", version: "n1", status: "pending" },
    ],
  });
  expect(calls).toContain("set waits");
  expect(calls).toContain("delete old");
  expect(calls).toContain("delete failed");
  expect(calls).not.toContain("download");
  expect(calls).not.toContain("delete waits");
});

test("a build that the updater does not delete stops no update", async () => {
  const calls = await start({
    others: [{ id: "old", version: "o1", status: "error" }],
    refuses: ["delete"],
  });
  expect(calls).toContain("set loaded");
});

test("a build in its first start deletes nothing: it may have to go back", async () => {
  const calls = await start({
    running: { ...GOOD, status: "pending" },
    others: [{ id: "back", version: "b1", status: "pending" }],
  });
  expect(calls).toContain("set loaded");
  expect(calls).not.toContain("delete back");
});

test("the answer to the first call may be lost", async () => {
  expect(await start({ losesFirstAnswer: true })).toContain(READY);
});

test.each<[string, () => Promise<Response>]>([
  ["no network", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["a server error", () => Promise.resolve(new Response("", { status: 503 }))],
  ["another page", () => Promise.resolve(new Response("<!doctype html>"))],
  ["other JSON", () => Promise.resolve(Response.json({ hello: 1 }))],
])("the running build stays good with %s", async (_, server) => {
  expect(await start({ server })).toEqual(["getFailedUpdate", READY]);
});

test("the running build stays good when the answer never comes", async () => {
  const calls = await start({
    server: () => never(),
    speed: 30,
    watchMs: 350,
  });
  expect(calls).toEqual(["getFailedUpdate", READY]);
});

test("a build whose checker has a fault never reports ready", async () => {
  expect(await start({ storageFault: true })).not.toContain(READY);
});

// On 2026-12-25 an emulator drew it some milliseconds before the answer.
test("nor when the first screen is drawn before the server's answer", async () => {
  const server = async () => {
    await Bun.sleep(400);
    // The script reads this app's entry, which is not there.
    return Response.json({ ...NEW_BUILD, apps: {} });
  };
  const calls = await start({
    server,
    drawnAfterMs: 0,
    watchMs: 1000,
  });
  expect(calls).toEqual(["getFailedUpdate"]);
});

test("a build that failed on the phone is not taken for a loaded one", async () => {
  const calls = await start({
    others: [{ id: "broken", version: "n1", status: "error" }],
  });
  expect(calls).toContain("delete broken");
  expect(calls).toContain("set loaded");
});

test("a build that the updater refuses to start did not fail", async () => {
  await start({ refuses: ["set"], page: "/ranking" });
  expect([...memory.keys()]).toEqual([]);
});

test("no restart on a page that holds a game, and then a restart", async () => {
  const phone = await launch({ holds: true, page: "/puzzles/3" });
  await Bun.sleep(400);
  expect(phone.calls).toContain("download");
  expect(phone.calls).not.toContain("set loaded");
  delete phone.dataset.appHold;
  await Bun.sleep(300);
  expect(phone.calls).toContain("set loaded");
});

describe("the server refuses this build", () => {
  /** The server's build: at first the running one, as before a deploy. */
  const deploys = (after: () => Promise<Response>, looks = 1) => {
    let count = 0;
    return () => (count++ < looks ? gives(OWN_BUILD)() : after());
  };

  test("a tap shows the bar, and the new build starts", async () => {
    const phone = await launch({
      server: deploys(gives(NEW_BUILD)),
      speed: 50,
    });
    await Bun.sleep(100);
    expect(phone.calls).toEqual(["getFailedUpdate", READY]);
    phone.refused(true);
    expect(phone.bar()).toBe("Getting the new version...");
    // Inside the 10 seconds it waits for its turn, and is not dropped.
    await Bun.sleep(400);
    expect(phone.calls).toContain("set loaded");
  });

  test("a request in the background shows none", async () => {
    const phone = await launch({
      server: deploys(gives(NEW_BUILD)),
      speed: 50,
    });
    await Bun.sleep(100);
    phone.refused(false);
    expect(phone.bar()).toBe("");
    await Bun.sleep(400);
    expect(phone.calls).toContain("set loaded");
    expect(phone.bar()).toBe("");
  });

  test("two signals at once load once", async () => {
    const phone = await launch({
      server: deploys(gives(NEW_BUILD)),
      speed: 50,
    });
    await Bun.sleep(100);
    phone.refused(false);
    phone.refused(true);
    await Bun.sleep(400);
    expect(phone.downloads).toHaveLength(1);
    expect(phone.asked).toHaveLength(2);
    // 10 seconds at this speed, less the timer's own small error.
    expect(phone.askedAt[1] - phone.askedAt[0]).toBeGreaterThan(190);
  });

  test("and names it as its own: that ends, after a second look", async () => {
    const phone = await launch({ server: gives(OWN_BUILD), speed: 100 });
    await Bun.sleep(100);
    phone.refused(true);
    await Bun.sleep(500);
    expect(phone.bar()).toBe("Update failed [Try again] [Close]");
    expect(phone.asked).toHaveLength(3);
    phone.tap("Try again")!.onclick!();
    expect(phone.bar()).toBe("Getting the new version...");
    await Bun.sleep(500);
    expect(phone.bar()).toBe("Update failed [Try again] [Close]");
    phone.tap("Close")!.onclick!();
    expect(phone.bar()).toBe("");
  });

  test("and its answer starts but never ends: the person sees that", async () => {
    const phone = await launch({
      server: deploys(() =>
        Promise.resolve(new Response(new ReadableStream())),
      ),
      speed: 100,
    });
    await Bun.sleep(100);
    phone.refused(true);
    await Bun.sleep(800);
    expect(phone.asked).toHaveLength(3);
    expect(phone.bar()).toBe("Update failed [Try again] [Close]");
  });

  test("and the file is gone by then: the second look finds the next build", async () => {
    let downloads = 0;
    const phone = await launch({
      server: deploys(gives(NEW_BUILD)),
      speed: 50,
    });
    const { Capacitor } = globalThis as unknown as {
      Capacitor: { nativePromise: (...call: unknown[]) => Promise<unknown> };
    };
    const answer = Capacitor.nativePromise;
    Capacitor.nativePromise = (...call) =>
      call[1] === "download" && downloads++ === 0
        ? Promise.reject(new Error("404"))
        : answer(...call);
    await Bun.sleep(100);
    phone.refused(true);
    await Bun.sleep(500);
    expect(downloads).toBe(2);
    expect(phone.calls).toContain("set loaded");
  });

  test("and so does a tap while a look for the page's own request waits", async () => {
    const phone = await launch({
      remembers: { [ON_TRIAL]: NEW_BUILD.id },
      speed: 50,
    });
    await Bun.sleep(150);
    phone.refused(false);
    phone.tap("Try again")!.onclick!();
    await Bun.sleep(400);
    expect(phone.calls).toContain("set loaded");
  });

  test("the person's tap loads a build again that did not start", async () => {
    const phone = await launch({
      remembers: { [ON_TRIAL]: NEW_BUILD.id },
      speed: 50,
    });
    await Bun.sleep(150);
    phone.tap("Close")!.onclick!();
    phone.refused(false);
    await Bun.sleep(400);
    expect(phone.bar()).toBe("");
    phone.refused(true);
    await Bun.sleep(400);
    expect(phone.calls).not.toContain("download");
    phone.tap("Try again")!.onclick!();
    await Bun.sleep(400);
    expect(phone.calls).toContain("set loaded");
  });

  test("a tap counts for one update: after it, no such build loads by itself", async () => {
    const phone = await launch({
      remembers: { [ON_TRIAL]: NEW_BUILD.id },
      refuses: ["download"],
      speed: 50,
    });
    await Bun.sleep(150);
    phone.tap("Try again")!.onclick!();
    await Bun.sleep(600);
    expect(phone.bar()).toBe("Update failed [Try again] [Close]");
    expect(phone.downloads).toHaveLength(2);
    phone.refused(true);
    await Bun.sleep(400);
    expect(phone.asked).toHaveLength(4);
    expect(phone.downloads).toHaveLength(2);
  });
});

describe("the app itself is too old for the build", () => {
  const needs = (oldest: string) =>
    gives({ ...NEW_BUILD, apps: { ...APPS, ios: { ...APPS.ios, oldest } } });

  test.each([
    ["1.9", "1.10", true],
    ["1.10", "1.9", false],
    ["1.0", "1", false],
    ["1.0", "1.0.1", true],
    ["2.0", "1.5", false],
  ])("app %s, oldest %s: too old %p", async (appVersion, oldest, isTooOld) => {
    const phone = await launch({ appVersion, server: needs(oldest) });
    await Bun.sleep(300);
    expect(phone.calls.includes("download")).toBe(!isTooOld);
    expect(phone.bar()).toBe("");
  });

  test("not when the updater does not tell the app's version", async () => {
    const phone = await launch({ refuses: ["current"], speed: 100 });
    await Bun.sleep(100);
    phone.refused(true);
    await Bun.sleep(400);
    expect(phone.bar()).toBe("Update failed [Try again] [Close]");
  });

  test("only a person who wants to go online sees it", async () => {
    const phone = await launch({ server: needs("1.1"), speed: 100 });
    await Bun.sleep(100);
    phone.refused(true);
    expect(phone.bar()).toBe(
      "Please update the app to play online. [Open the store] [Close]",
    );
    phone.tap("Open the store")!.onclick!();
    expect(phone.calls.at(-1)).toBe("open https://apple.test");
    // The second look asks the next test's server otherwise.
    await Bun.sleep(200);
    expect(phone.asked).toHaveLength(2);
  });
});

describe("the page from before the restart", () => {
  const NEW = { id: "loaded", version: NEW_BUILD.id, status: "pending" };
  const note = (change: object = {}) => ({
    [RETURN_TO]: JSON.stringify({
      page: "/game/abc?x=1",
      build: NEW_BUILD.id,
      time: Date.now(),
      ...change,
    }),
  });

  test("is noted before the restart", async () => {
    await start({ page: "/game/abc" });
    expect(JSON.parse(memory.get(RETURN_TO)!)).toMatchObject({
      page: "/game/abc",
      build: NEW_BUILD.id,
    });
  });

  test("opens after ready, once", async () => {
    const calls = await start({ running: NEW, remembers: note() });
    expect(calls).toEqual(["getFailedUpdate", READY, "open /game/abc?x=1"]);
    expect(memory.has(RETURN_TO)).toBe(false);
  });

  test.each<[string, object]>([
    ["is older than 5 minutes", { time: Date.now() - 301_000 }],
    ["is for a build that did not start", { build: "other" }],
    ["is the home page", { page: "/" }],
  ])("does not open when it %s", async (_, change) => {
    const calls = await start({ running: NEW, remembers: note(change) });
    expect(calls).toEqual(["getFailedUpdate", READY]);
    expect(memory.has(RETURN_TO)).toBe(false);
  });

  test("does not open when the person has touched the home page", async () => {
    const phone = await launch({
      running: NEW,
      remembers: note(),
      drawnAfterMs: 300,
    });
    phone.touch();
    await Bun.sleep(500);
    expect(phone.calls).toEqual(["getFailedUpdate", READY]);
  });
});

describe("a look tells the server", () => {
  const questions = async (options: Options) => {
    const phone = await launch({ server: gives(OWN_BUILD), ...options });
    await Bun.sleep(300);
    return phone.asked.map((url) => url.search);
  };

  test("its build, its system and its version", async () => {
    expect(await questions({})).toEqual(["?from=g1&system=ios&app=1.0"]);
  });

  test("a build that did not start, once", async () => {
    const remembers = { [ON_TRIAL]: "bad" };
    expect(await questions({ remembers })).toEqual([
      "?from=g1&system=ios&app=1.0&failed=bad",
    ]);
    expect(memory.get(REPORTED)).toBe("bad");
    expect(
      await questions({ remembers: { ...remembers, [REPORTED]: "bad" } }),
    ).toEqual(["?from=g1&system=ios&app=1.0"]);
  });

  test("again, when no answer came", async () => {
    const server = () => Promise.reject(new TypeError("Failed to fetch"));
    await questions({ remembers: { [ON_TRIAL]: "bad" }, server });
    expect(memory.has(REPORTED)).toBe(false);
  });

  test("the updater's word for it comes first", async () => {
    // It names a build that this script has no note of.
    const phone = await launch({ server: gives(OWN_BUILD), failed: "bad" });
    await Bun.sleep(300);
    expect(phone.asked[0].searchParams.get("failed")).toBe("bad");
    expect(memory.get(ON_TRIAL)).toBe("bad");
  });
});
