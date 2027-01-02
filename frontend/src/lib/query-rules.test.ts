import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  onlineManager,
  QueryClient,
  QueryObserver,
  timeoutManager,
  type DefaultOptions,
} from "@tanstack/react-query";
import { UpdateNeededError } from "./app-update";
import { QUERY_RULES, readNetworkAtStart } from "./query-rules";

/** The library's own rule in a browser. Here it would be another one: no page. */
const LIBRARY: DefaultOptions["queries"] = { retry: 3 };

/** The pauses before each new try, in ms. They take no time here. */
let waits: number[] = [];
timeoutManager.setTimeoutProvider({
  setTimeout: (done, ms) => {
    // The library's clock for unused answers is longer, and never ends here.
    if (ms && ms < 60_000) {
      waits.push(ms);
      queueMicrotask(done);
    }
    return 0;
  },
  clearTimeout: () => undefined,
  setInterval: () => 0,
  clearInterval: () => undefined,
});

const clients: QueryClient[] = [];
const ask = async (
  rules: DefaultOptions["queries"],
  error: Error = new TypeError("Failed to fetch"),
) => {
  waits = [];
  let tries = 0;
  const client = new QueryClient({ defaultOptions: { queries: rules } });
  clients.push(client);
  client.mount();
  const observer = new QueryObserver(client, {
    queryKey: ["a"],
    queryFn: () => {
      tries += 1;
      return Promise.reject(error);
    },
  });
  observer.subscribe(() => undefined);
  await Bun.sleep(20);
  return {
    waits,
    tries: () => tries,
    status: () => observer.getCurrentResult().status,
  };
};

beforeEach(() => onlineManager.setOnline(true));
afterEach(() => {
  for (const client of clients.splice(0)) {
    client.clear();
    client.unmount();
  }
  onlineManager.setOnline(true);
});

describe("with a network", () => {
  test("a request that fails gets the same tries at the same times as before", async () => {
    const before = await ask(LIBRARY);
    const now = await ask(QUERY_RULES);
    expect(before.waits).toEqual([1000, 2000, 4000]);
    expect(now.waits).toEqual(before.waits);
    expect([before.tries(), now.tries()]).toEqual([4, 4]);
    expect(now.status()).toBe("error");
  });

  test("an old build is not asked about again", async () => {
    const { tries } = await ask(QUERY_RULES, new UpdateNeededError("old"));
    expect(tries()).toBe(1);
  });
});

describe("the site, in a browser that says offline with a good network", () => {
  test("does not believe it, so votes and settings are saved", async () => {
    readNetworkAtStart({ isApp: false, isOnline: false });
    expect(onlineManager.isOnline()).toBe(true);
    const { waits } = await ask(QUERY_RULES);
    expect(waits).toEqual([1000, 2000, 4000]);
  });
});

describe("without a network", () => {
  test("the page knows at once, and asks again when the network is back", async () => {
    readNetworkAtStart({ isApp: true, isOnline: false });
    const old = await ask(LIBRARY);
    // What a player saw: it waits, and nobody has asked.
    expect([old.tries(), old.status()]).toEqual([0, "pending"]);

    const now = await ask(QUERY_RULES);
    expect([now.tries(), now.status()]).toEqual([1, "error"]);
    onlineManager.setOnline(true);
    await Bun.sleep(20);
    expect(now.tries()).toBeGreaterThan(1);
  });
});
