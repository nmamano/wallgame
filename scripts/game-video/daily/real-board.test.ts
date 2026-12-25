/**
 * The real-board item (store.mjs ITEM_KINDS; Wall Game Growth, 2026-12-25):
 * a finished camera video with Growth's block and Nil's yes. It is approved
 * from the start and posts as any approved item, with no AI label.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { trackedLink, YOUTUBE_LINK } from "./copy.mjs";
import { createItemPoster } from "./review-post.mjs";
import { createDaily, logRow } from "./routes.mjs";
import { directorText, reviewView } from "./review.mjs";
import { openStore, PLATFORMS, stage } from "./store.mjs";
import { testTmp } from "../test-tmp";

const TEST_TMP = testTmp();
const STOPS: (() => void)[] = [];
afterAll(() => STOPS.forEach((stop) => stop()));

const TEXT = [
  "X: a real wooden wall game",
  "YouTube title: I built a real wall game",
  `YouTube description: the board game, on wood. Play it: ${YOUTUBE_LINK}`,
  "TikTok: a real wooden wall game",
  "Instagram: a real wooden wall game",
  "Facebook: a real wooden wall game",
  `Bluesky: a real wooden wall game ${trackedLink("bluesky")}`,
  `Threads: a real wooden wall game ${trackedLink("threads")}`,
].join("\n");
const YES = "Nil, 2026-12-25, ask to Growth: yes, post the real board video";
const BY = "Wall Game Growth";

const DIR = TEST_TMP.dir("daily-real-board-files-");
/** A short MP4 of `size`, encoded once as the file loads (board e1bc507c). */
const encode = (name: string, size: string, codec: string[]): string => {
  const path = join(DIR, `${name}.mp4`);
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-f", "lavfi"],
    ...["-i", `testsrc=size=${size}:rate=30:duration=4`],
    ...["-pix_fmt", "yuv420p", ...codec, path],
  ]);
  return path;
};
const UPRIGHT = encode("upright", "108x192", ["-c:v", "libx264"]);
const LYING = encode("lying", "192x108", ["-c:v", "mpeg4"]);
/** The same with the GPS tag that a phone writes. */
const TAGGED = encode("tagged", "108x192", [
  ...["-c:v", "libx264", "-metadata", "location=+12.3400+056.7800/"],
]);

interface Item {
  id: string;
  kind: string;
  state: string;
  gameId: null;
  approval: { by: string; nilYes: string } | null;
  render: { video: { path: string; sha256: string } };
  posts: Record<string, unknown>;
  posting: { platforms: string[] };
}

/** The app on a new data dir, with a POST that takes `change`s of a good request. */
const app = async () => {
  const dir = TEST_TMP.dir("daily-real-board-test-");
  const daily = createDaily({
    dataDir: dir,
    env: { PATH: process.env.PATH!, TMPDIR: TEST_TMP.root },
    backupWindow: null,
    send: () => Promise.resolve(),
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    void daily.handle(req, res, url).then((done: boolean) => {
      if (!done) res.writeHead(404).end();
    });
  });
  STOPS.push(() => {
    daily.stop();
    server.close();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: object) => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json()) as Item & { error?: string };
  };
  const store = openStore(dir);
  return {
    daily,
    store,
    base,
    post,
    add: (change: object = {}) =>
      post("/api/daily/real-board", {
        video: UPRIGHT,
        text: TEXT,
        copyVersion: "growth-copy-9",
        nilYes: YES,
        by: BY,
        ...change,
      }),
  };
};

describe("the way in", () => {
  test("a video, a block and Nil's yes make an approved item with the app's own copy of the video", async () => {
    const { store, add, base } = await app();
    const made = await add();
    expect(made).toMatchObject({
      kind: "real board",
      state: "approved",
      gameId: null,
      approval: { by: `Nil, through ${BY}`, nilYes: YES },
    });
    expect(made.render.video.path).not.toBe(UPRIGHT);
    expect(readFileSync(made.render.video.path)).toEqual(readFileSync(UPRIGHT));
    const item = store.item(made.id) as Item;
    expect(stage(item)).toBe("attached");
    expect(store.approvedQueue().map((i: Item) => i.id)).toEqual([made.id]);
    // The pages that list every item still answer.
    const state = (await (await fetch(`${base}/api/daily/state`)).json()) as {
      items: { id: string; staleCopy: string | null }[];
    };
    expect(state.items).toMatchObject([{ id: made.id, staleCopy: null }]);
    expect(
      reviewView(store, { pacific: "Sat 21:00 PT", willPost: true, why: null })
        .approved,
    ).toHaveLength(1);
  });

  test("with no yes, no name, a bad text or a bad file there is no item and no file", async () => {
    const { store, add } = await app();
    for (const [change, why] of [
      [{ nilYes: undefined }, "Without it nothing posts"],
      [{ nilYes: "  " }, "Without it nothing posts"],
      [{ by: "" }, "the agent that took Nil's yes"],
      [{ text: TEXT.replace("X:", "X: https://wallgame.io") }, "link"],
      [{ copyVersion: undefined }, "copyVersion"],
      [{ video: "real.mp4" }, "the absolute path"],
      [{ video: join(DIR, "none.mp4") }, "no file"],
      [{ video: LYING }, "not h264; its frames are 192x108, not upright"],
      [{ video: TAGGED }, "it can tell where it was filmed (location"],
    ] as const) {
      expect((await add(change)).error).toContain(why);
    }
    expect(store.items()).toEqual([]);
    expect(readdirSync(store.dirs.videos)).toEqual([]);
  });

  test("one video makes one item; a dropped one may come again", async () => {
    const { store, add, post } = await app();
    const first = await add();
    expect((await add()).error).toContain(
      `this is a video of ${first.id} (approved)`,
    );
    await post("/api/daily/drop", { item: first.id, why: "a new text" });
    expect((store.item(first.id) as Item).state).toBe("discarded");
    expect((await add()).state).toBe("approved");
  });

  test("a game video that Nil discarded or revised does not come in this way", async () => {
    const { store, add } = await app();
    const made = await add();
    const game = { ...(store.item(made.id) as Item), kind: "game" };
    const file = join(store.dirs.items, `${made.id}.json`);
    const sha = made.render.video.sha256;
    writeFileSync(file, JSON.stringify({ ...game, state: "discarded" }));
    expect((await add()).error).toContain(`${made.id} (discarded)`);
    // An older render, which only his review still names.
    const revised = {
      ...game,
      state: "draft",
      render: null,
      reviews: [{ action: "revise", videoSha256: sha }],
    };
    writeFileSync(file, JSON.stringify(revised));
    expect((await add()).error).toContain(`${made.id} (draft)`);
  });

  test("the ffmpeg line of the refusal makes a file that comes in, with no place in it", async () => {
    const { add } = await app();
    const line = /To make the file right: ffmpeg (.*)$/.exec(
      (await add({ video: TAGGED })).error ?? "",
    )![1];
    const out = join(DIR, "made.mp4");
    // Not scaled up: 1080 px takes seconds on a busy box.
    const args = line.replaceAll('"', "").replace("1080", "108").split(" ");
    execFileSync("ffmpeg", [
      ...["-v", "error", "-y"],
      ...args.map((a) => (a === "IN" ? TAGGED : a === "OUT.mp4" ? out : a)),
    ]);
    const { render } = await add({ video: out });
    expect(readFileSync(render.video.path).includes("+12.34")).toBe(false);
  });

  test("Nil may take his yes back; the steps of a game video refuse it", async () => {
    const { store, add, post } = await app();
    const { id } = await add();
    for (const step of ["render", "lint", "preview", "direct"]) {
      const r = await post(`/api/daily/${step}`, {
        item: id,
        edl: {},
        plies: "0..1",
      });
      expect(r.error).toContain(`${step} works only on a game item`);
    }
    expect((await post("/api/daily/copy", { item: id })).error).toContain(
      "crew.mjs drop, then crew.mjs real-board again",
    );
    store.withdraw(id, { notes: "", by: "Nil", memberId: "m" });
    const told = directorText(store.item(id) as Item, "withdraw", "");
    expect(told).toContain(`${id} (real board)`);
    expect(told).toContain("the item is discarded, and nothing posts");
    expect(store.item(id)).toMatchObject({
      state: "discarded",
      approval: null,
    });
  });
});

describe("its post", () => {
  test("every platform takes it, and none gets an AI or altered-content label", async () => {
    const { daily, store, add } = await app();
    const { id } = await add();
    const item = store.item(id) as Item;
    const video = readFileSync(item.render.video.path);
    await daily.asThePost(async () => {
      for (const platform of PLATFORMS) {
        const r = (await daily.postPlatform(platform, {
          item,
          video,
          beforeCommit: () => undefined,
        })) as { ok: boolean; error?: string; requestsFile: string };
        expect([platform, r.ok, r.error]).toEqual([platform, true, undefined]);
        // YouTube always sends its field, so the value counts there.
        const sent = readFileSync(r.requestsFile, "utf8").replace(
          /"containsSyntheticMedia":\s*false/,
          "",
        );
        expect([
          platform,
          /made_with_ai|is_ai_generated|synthetic/i.test(sent),
        ]).toEqual([platform, false]);
      }
    });
  });

  test("a slot takes it in turn; X joins only after x-on; the log row names its kind", async () => {
    const { store, add } = await app();
    const { id } = await add();
    const rows: Record<string, unknown>[] = [];
    const poster = createItemPoster({
      store,
      // As routes.mjs: X and Facebook are paused, X lifts for one item.
      modeReasons: (item?: { unpaused?: Record<string, unknown> }) => ({
        x: item?.unpaused?.x ? [] : ["paused"],
        youtube: [],
        "instagram-story": [],
        facebook: ["paused"],
      }),
      readVideo: (path: string) => readFileSync(path),
      postPlatform: (platform: string) =>
        Promise.resolve({
          ok: true,
          mode: "live",
          at: "2026-12-27T05:00:00.000Z",
          postId: `${platform}-1`,
          url: "https://example.test/1",
        }),
      logPost: (item: Item, platform: string, result: object) => {
        rows.push(logRow(item, platform, result));
      },
      tiktokWaiting: () => Promise.resolve(null),
      lastLiveSlotAt: () => null,
      youtubeRecent: () => Promise.resolve([]),
    });
    store.unpause(id, "x", BY);
    const done = await poster.postNext({ slotAt: "2026-12-27T05:00:00.000Z" });
    expect(done).toMatchObject({
      kind: "posted",
      itemId: id,
      platforms: ["x", "youtube", "instagram-story"],
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({
        itemId: id,
        kind: "real board",
        gameId: null,
        swingSize: null,
        approver: `Nil, through ${BY}`,
      });
    }
    expect(existsSync((store.item(id) as Item).render.video.path)).toBe(true);
  });
});
