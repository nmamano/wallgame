/**
 * What the phone app's start script decides (mobile/web/app-start.ts), with a
 * stand-in for the updater. The proof on real phones is mobile/test/updates.ts;
 * here are the cases that a phone shows only by luck.
 */
import { expect, test } from "bun:test";

interface Bundle {
  id: string;
  version: string;
  status: string;
}
const GOOD: Bundle = { id: "good", version: "g1", status: "success" };
const NEW_BUILD = { id: "n1", files: [{ name: "a.js", hash: "0" }] };

const realTimeout = globalThis.setTimeout;
const never = <T>() => Promise.withResolvers<T>().promise;

/** The build on trial, as the phone remembers it. */
let onTrial: string | undefined;

let run = 0;
/** Starts the script and returns its calls to the updater, but for `current`. */
const start = async ({
  running = GOOD,
  others = [],
  page = "/",
  server = () => Promise.resolve(Response.json(NEW_BUILD)),
  losesFirstAnswer = false,
  storageFault = false,
  refusesDelete = false,
  failedBefore,
  drawnAfterMs = 50,
  watchMs = 500,
  speed = 1,
}: {
  running?: Bundle;
  others?: Bundle[];
  page?: string;
  server?: () => Promise<Response>;
  losesFirstAnswer?: boolean;
  storageFault?: boolean;
  refusesDelete?: boolean;
  /** The id of the build that did not start. */
  failedBefore?: string;
  drawnAfterMs?: number;
  watchMs?: number;
  /** How many times faster the script's own waits end. */
  speed?: number;
}) => {
  const calls: string[] = [];
  onTrial = failedBefore;
  let count = 0;
  const dataset: { firstScreen?: string } = {};
  const location = { pathname: page };
  realTimeout(() => (dataset.firstScreen = "drawn"), drawnAfterMs);
  const answers: Record<string, unknown> = {
    current: { bundle: running },
    getFailedUpdate: null,
    list: { bundles: [running, ...others] },
    download: { id: "loaded" },
  };
  Object.assign(globalThis, {
    APP_SERVER: "https://server.test",
    setTimeout: (done: () => void, ms: number) => realTimeout(done, ms / speed),
    Capacitor: {
      nativePromise: (_: string, method: string, options: { id?: string }) => {
        if (method !== "current")
          calls.push(options.id ? `${method} ${options.id}` : method);
        if (method === "set" && onTrial !== NEW_BUILD.id)
          calls.push("the phone does not know the build on trial");
        count += 1;
        if (losesFirstAnswer && count === 1) return never();
        if (refusesDelete && method === "delete")
          return Promise.reject(new Error("Delete failed"));
        return Promise.resolve(answers[method]);
      },
    },
    document: {
      documentElement: { dataset },
      getElementById: () => ({ innerText: "Play vs AI" }),
      createElement: () => ({ style: {}, append: () => undefined }),
      body: { append: () => calls.push("offers again") },
    },
    location,
    localStorage: {
      getItem: () => {
        // Stands for any fault in the script's own code.
        if (storageFault) throw new ReferenceError("a fault of the checker");
        return onTrial ?? null;
      },
      setItem: (_: string, build: string) => (onTrial = build),
      removeItem: () => (onTrial = undefined),
    },
    fetch: server,
  });
  run += 1;
  await import(`../mobile/web/app-start.ts?run=${run}`);
  await Bun.sleep(watchMs);
  const seen = [...calls];
  // A script that still waits would call into the next test.
  if (!dataset.firstScreen || page !== "/") {
    dataset.firstScreen = "drawn";
    location.pathname = "/";
    await Bun.sleep(250);
  }
  return seen;
};
const READY = "notifyAppReady";

// The updater goes back to the last build that was ready. On 2026-12-25 an
// iPhone went back to the store's build: the running one had not reported yet.
test("a new build is loaded, and starts after the running one is ready", async () => {
  const calls = await start({ running: { ...GOOD, status: "pending" } });
  expect(calls.slice(-2)).toEqual([READY, "set loaded"]);
  expect(calls.slice(0, -2)).toEqual(["getFailedUpdate", "list", "download"]);
});

test.each(["success", "pending"])(
  "a running build (%s) that draws nothing still loads its repair",
  async (status) => {
    const calls = await start({
      running: { ...GOOD, status },
      drawnAfterMs: 60_000,
      speed: 50,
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
  const calls = await start({ failedBefore: NEW_BUILD.id });
  expect(calls).toEqual(["getFailedUpdate", "offers again", READY]);
  expect(onTrial).toBe(NEW_BUILD.id);
});

// Else the store's next app, which starts without it, calls it a failed one.
test("a build that is ready is not on trial any more", async () => {
  await start({
    running: { id: "loaded", version: NEW_BUILD.id, status: "pending" },
    failedBefore: NEW_BUILD.id,
  });
  expect(onTrial).toBeUndefined();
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
    refusesDelete: true,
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
  const calls = await start({ server: () => never(), speed: 10 });
  expect(calls).toEqual(["getFailedUpdate", READY]);
});

test("a build whose checker has a fault never reports ready", async () => {
  expect(await start({ storageFault: true })).not.toContain(READY);
});

// On 2026-12-25 an emulator drew it some milliseconds before the answer.
test("nor when the first screen is drawn before the server's answer", async () => {
  const server = async () => {
    await Bun.sleep(400);
    return Response.json(NEW_BUILD);
  };
  const calls = await start({
    storageFault: true,
    server,
    drawnAfterMs: 0,
    watchMs: 1000,
  });
  expect(calls).toEqual(["getFailedUpdate"]);
});

test("no restart on a page that holds a board", async () => {
  const calls = await start({ page: "/study-board" });
  expect(calls).toContain("download");
  expect(calls).not.toContain("set loaded");
});
