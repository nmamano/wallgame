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

const never = <T>() => Promise.withResolvers<T>().promise;

let run = 0;
/** Starts the script and returns its calls to the updater, but for `current`. */
const start = async ({
  running = GOOD,
  others = [],
  page = "/",
  server = () => Promise.resolve(Response.json(NEW_BUILD)),
  losesFirstAnswer = false,
  storageFault = false,
}: {
  running?: Bundle;
  others?: Bundle[];
  page?: string;
  server?: () => Promise<Response>;
  losesFirstAnswer?: boolean;
  storageFault?: boolean;
}) => {
  const calls: string[] = [];
  let count = 0;
  // The page needs longer for its first screen than the server for its answer.
  const dataset: { firstScreen?: string } = {};
  setTimeout(() => (dataset.firstScreen = "drawn"), 50);
  const answers: Record<string, unknown> = {
    current: { bundle: running },
    getFailedUpdate: null,
    list: { bundles: [running, ...others] },
    download: { id: "loaded" },
  };
  Object.assign(globalThis, {
    APP_SERVER: "https://server.test",
    Capacitor: {
      nativePromise: (_: string, method: string, options: { id?: string }) => {
        if (method !== "current")
          calls.push(options.id ? `${method} ${options.id}` : method);
        count += 1;
        if (losesFirstAnswer && count === 1) return never();
        return Promise.resolve(answers[method]);
      },
    },
    document: {
      documentElement: { dataset },
      getElementById: () => ({ innerText: "Play vs AI" }),
    },
    location: { pathname: page },
    localStorage: {
      getItem: () => {
        // Stands for any fault in the script's own code.
        if (storageFault) throw new ReferenceError("a fault of the checker");
        return null;
      },
    },
    fetch: server,
  });
  run += 1;
  await import(`../mobile/web/app-start.ts?run=${run}`);
  await Bun.sleep(300);
  return calls;
};
const READY = "notifyAppReady";

test("a new build is loaded and started", async () => {
  const calls = await start({});
  expect(calls).toContain(READY);
  expect(calls.filter((call) => call !== READY)).toEqual([
    "getFailedUpdate",
    "list",
    "download",
    "set loaded",
  ]);
});

test("a build that waits on the phone starts without a download, and older ones go", async () => {
  const calls = await start({
    others: [
      { id: "old", version: "o1", status: "pending" },
      { id: "waits", version: "n1", status: "pending" },
    ],
  });
  expect(calls).toContain("set waits");
  expect(calls).toContain("delete old");
  expect(calls).not.toContain("download");
  expect(calls).not.toContain("delete waits");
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
  ["an answer that never comes", () => never()],
])("the running build stays good with %s", async (_, server) => {
  expect(await start({ server })).toEqual(["getFailedUpdate", READY]);
});

test("a build whose checker has a fault never reports ready", async () => {
  expect(await start({ storageFault: true })).not.toContain(READY);
});

// The last test: its script waits on for the end of the game.
test("no restart on a page that holds a board", async () => {
  const calls = await start({ page: "/study-board" });
  expect(calls).toContain("download");
  expect(calls).not.toContain("set loaded");
});
