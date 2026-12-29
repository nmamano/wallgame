/**
 * The video items: one file per video, and the only state the daily
 * pipeline keeps (Nil's review queue, 2026-10-28). The director picks a
 * game as an item and makes it; Nil reviews finished items on the app's
 * /review page; an approved item posts at a slot (Wall Game Worker 1's
 * review-post.mjs and scheduler.mjs).
 *
 *   draft -> finished -> approved -> posting -> posted
 *     ^         |   \-> discarded           \-> post-failed
 *     \-revise--/
 *
 * - draft: the director's production. Its steps (direct, render, check,
 *   copy) work only in draft, except a new list or block on a finished
 *   item, which a new list sends back to draft. Where production stands is
 *   derived from the item's fields (stage), not stored.
 * - finished: the director's check passed (every still ok). It is IN REVIEW
 *   when Growth's block is for its current video (reviewState); this too is
 *   derived, so a new render leaves review by itself.
 * - approved, discarded, draft again (revise): Nil's review actions; an
 *   approved item that no slot took yet goes back to finished (withdraw).
 * - posting, posted, post-failed and posts{}: the poster's alone.
 *
 * Every step checks the state it starts from. The checks are the point of
 * this file: the steps are run by an agent woken by a schedule, possibly in a
 * different session from the one that started the item, and a post must not
 * be reachable from anything but Nil's approval of THIS video and THIS block.
 *
 * A COPY BLOCK BELONGS TO ONE VIDEO. It is stored with the sha256 of the
 * item's MP4 when it came in (forVideoSha256). A render that makes other
 * bytes leaves it stale; a render of the same list from the capture cache
 * makes the same bytes, so the block stays good.
 *
 * Every write goes to a scratch file first and is renamed into place, so a
 * crash never leaves half a record.
 *
 * THE DAY FILES (cycles/) are history: the daily flow before the review
 * queue kept one file per UTC day with up to three candidates and an ask.
 * At start-up an old day file is brought to version 3 (migrateV1,
 * migrateV2; the old file is kept next to it as <day>.v1.json or
 * <day>.v2.json), and each of its candidates becomes an item
 * (itemFromDay). Nothing writes a day file after that.
 */
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  readdirSync,
  appendFileSync,
  copyFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { createHash } from "node:crypto";
import { COPY_LINES, copyHeldReason, copySha256 } from "./copy.mjs";
import { MUSIC_TRACKS, mayPlay } from "../music-tracks.mjs";
import { placeTraces, probe } from "./tools.mjs";
import { vetChecks } from "./script.mjs";
import { STORY_MIN_SECONDS } from "./post-instagram.mjs";
import { TIKTOK_MAX_BYTES } from "./post-tiktok.mjs";
import { isLabGame } from "../lab-game.mjs";

/**
 * A day file's format. migrateV1 turns a version 1 file into version 2, and
 * migrateV2 a version 2 file into this one.
 */
export const VERSION = 3;

/** A video item's file format (the review queue; day files are history). */
export const ITEM_VERSION = 4;

/**
 * A video item's states, as stored. "In review" is not one: it is derived
 * on a finished item (reviewState). The poster alone writes posting,
 * posted and post-failed.
 */
export const ITEM_STATES = [
  "draft",
  "finished",
  "approved",
  "discarded",
  "posting",
  "posted",
  "post-failed",
];

/**
 * What an item makes. "game": a daily video of one game, from an edit list
 * rendered on the 4090. "special": a one-off made outside the renderer (a
 * composite, e.g. a posted video on a billboard; Wall Game PM, 2026-11-26),
 * tied to the game of the posted item it shows. Its video comes in by
 * `attachSpecial`, with no edit list, no render and no contact sheet. An
 * item from before kinds has no `kind` field: a game item (isSpecial).
 * "real board": a finished video made with a camera, of a physical board
 * (Wall Game Growth, 2026-12-25). It has no game, script, render or vet:
 * Nil's yes comes to Growth with the video, and addRealBoard makes the item
 * approved with it.
 */
export const ITEM_KINDS = ["game", "special", "real board"];

/** Whether the item is a special item (ITEM_KINDS). */
export const isSpecial = (item) => item.kind === "special";

/** Whether the item is a real-board item (ITEM_KINDS). */
export const isRealBoard = (item) => item.kind === "real board";

/**
 * Whether the item's video has an AI voice: its render result has at least
 * one narration line. finishRender keeps the result's narration as
 * `render.narration`: null for a render with no voice, absent on items
 * rendered before narration. So it describes the rendered video, not the
 * script.
 */
export const isNarrated = (item) =>
  Boolean(item.render?.narration?.lines?.length);

/**
 * Whether the item's posts carry the platform's altered or AI content
 * label: a special shows altered footage of a real place (Wall Game PM,
 * 2026-11-26), and a narrated video has an AI voice (Nil, ask 2cff0f2e).
 * Camera footage of a real board has neither, so the label would be false.
 */
export const hasAiLabel = (item) => isSpecial(item) || isNarrated(item);

/** An item id: v-<UTC day it was picked>-<label or number>. */
export const ITEM_ID = /^v-\d{4}-\d{2}-\d{2}-[A-Za-z0-9]+$/;
export const itemId = (day, label) => `v-${day}-${label}`;

/**
 * Why an item's armed approval of its fixed render (armFixedApproval) may
 * not apply now, or null. Void when a review came after the revise it was
 * armed with; it waits while the item is not in review; and it never binds
 * the video Nil revised.
 * @param {any} item
 * @returns {string | null}
 */
export const fixedApprovalProblem = (item) => {
  const armed = item.fixedApproval;
  if (!armed) return `${item.id} has no armed approval`;
  const last = item.reviews.at(-1);
  if (last?.action !== "revise" || last.askId !== armed.askId) {
    return `${item.id}'s armed approval is void: a review came after Nil's revise (ask ${armed.askId})`;
  }
  if (reviewState(item) !== "in-review") {
    return `${item.id} is not in review yet (a new render, its check and vet, and a new block)`;
  }
  if (item.render.video.sha256 === armed.revisedVideoSha256) {
    return `${item.id}'s video is the one Nil revised`;
  }
  return null;
};

/**
 * Where a finished item stands: "in-review" when the latest independent
 * review of its current video passed (rule R10: a fail recorded later
 * takes the item out of review, Video Reviewer 2, 2026-10-28), Growth's
 * block is for that video and, after a revise, both the render and the
 * block came later than Nil's revise (Growth's rule, 2026-10-28: a revised
 * item is in review again only with a new render AND a new block); else
 * "waiting-copy" (the vet and the copy come before review). Null for any
 * other state.
 */
export const reviewState = (item) => {
  if (item.state !== "finished") return null;
  const vetted = currentVet(item)?.verdict === "pass";
  const fresh =
    item.copy !== null &&
    item.copy.forVideoSha256 === item.render?.video?.sha256;
  const revise = item.reviews.filter((r) => r.action === "revise").at(-1);
  const afterRevise =
    !revise ||
    (item.render?.finishedAt > revise.at && item.copy?.storedAt > revise.at);
  return vetted && fresh && afterRevise && !scriptAfterRender(item)
    ? "in-review"
    : "waiting-copy";
};

/**
 * The states of an item that posts, may post or did post. Only ONE video of
 * a game ever posts (Wall Game Director, 2026-10-28): Nil cannot approve an
 * item, and the director cannot pick a game, while another item of the
 * game is in one of these. Two videos of a game may be in work or in review
 * together (an A/B of edits).
 */
/**
 * Whether an approved item is held from posting (store.hold): its hold
 * names the video its approval binds. A new approved render is not held.
 */
export const isHeld = (item) =>
  item.state === "approved" &&
  !!item.hold &&
  item.hold.videoSha256 === item.approval?.videoSha256;

/**
 * The platforms whose pause one item may lift (store.unpause): X only, for
 * the biggest bangers (Nil, 2026-12-17, ask eeac1bfb).
 */
export const UNPAUSABLE = ["x"];

export const ONE_POST_STATES = ["approved", "posting", "posted", "post-failed"];

/**
 * The tracks of an item's render that may not play now ({track, license};
 * an unknown track has the license "unknown"). `direct` and the renderer
 * refuse such a track for a new list, but a render made before that gate
 * (or a license that changed later) can still carry one (Video Reviewer 2,
 * 2026-10-28), so approve and post check it again.
 */
export const blockedMusic = (item) =>
  (item.render?.music ?? []).flatMap(({ track }) => {
    const known = MUSIC_TRACKS.find((t) => t.slug === track);
    return known && mayPlay(known)
      ? []
      : [{ track, license: known?.license ?? "unknown" }];
  });

const musicProblem = (item) => {
  const [bad] = blockedMusic(item);
  return bad && `the music ${bad.track} has the license ${bad.license}`;
};

/**
 * Why a camera video cannot post to every platform, as lines. Phone files
 * are often HEVC, and turned by a flag that some platforms ignore; the
 * renderer's own videos are right by construction.
 * @param {{ width: number, height: number, videoCodec: string,
 *   audioCodec: string | null, duration: number, bytes: number }} v
 */
const cameraVideoProblems = (v) => [
  ...(v.videoCodec === "h264"
    ? []
    : [`its video is ${v.videoCodec}, not h264`]),
  ...(v.audioCodec === null || v.audioCodec === "aac"
    ? []
    : [`its sound is ${v.audioCodec}, not aac`]),
  ...(v.height > v.width
    ? []
    : [`its frames are ${v.width}x${v.height}, not upright`]),
  ...(v.duration >= STORY_MIN_SECONDS
    ? []
    : [
        `it is ${v.duration} s; Instagram takes ${STORY_MIN_SECONDS} s at least`,
      ]),
  ...(v.bytes <= TIKTOK_MAX_BYTES
    ? []
    : [
        `it is ${v.bytes} bytes; TikTok's upload here takes ${TIKTOK_MAX_BYTES} at most`,
      ]),
];

/** Item states that a post may come from: the poster's own steps. */
const POSTABLE = ["approved", "posting"];

/**
 * Why `platform` may not post `item` now, or null: the last guard before a
 * public post, which no caller can skip (Video Reviewer 2, 2026-10-28; it
 * was the day store's checkPost). The item must be approved (or posting),
 * the video's bytes and the block must be the ones Nil approved, the block
 * must have every line, and the platform must not have the post already,
 * nor maybe have it (pending: the app stopped during its final request;
 * uncertain: no clear answer to it) unless a person checked the account
 * and says it is not there (`confirmedNotPosted`).
 * @param {any} item
 * @param {string} platform
 * @param {{ videoSha256: string, confirmedNotPosted: boolean }} given
 */
export const postProblem = (
  item,
  platform,
  { videoSha256, confirmedNotPosted },
) => {
  if (!PLATFORMS.includes(platform)) return `${platform} is not a platform`;
  if (!POSTABLE.includes(item.state)) {
    return `${item.id} is ${item.state}; a post needs it ${POSTABLE.join(" or ")}`;
  }
  const a = item.approval;
  if (!a) return `${item.id} has no approval`;
  if (videoSha256 !== a.videoSha256) {
    return `the video is not the one Nil approved for ${item.id}`;
  }
  if (!item.copy || copySha256(item.copy.block) !== a.copySha256) {
    return `the copy block is not the one Nil approved for ${item.id}`;
  }
  const music = musicProblem(item);
  if (music) return `${music}: ${item.id} may not post`;
  const missing = COPY_LINES.filter(
    ([, field]) => typeof item.copy.block[field] !== "string",
  ).map(([label]) => label);
  if (missing.length) {
    return `the approved copy block of ${item.id} has no ${missing.join(", ")} line`;
  }
  const last = item.posts[platform];
  if (last?.ok === true) return `${platform} already has ${item.id}`;
  if ((last?.pending || last?.uncertain) && !confirmedNotPosted) {
    return `${platform} may already have ${item.id} (${last.pending ? "the app stopped during" : "no clear answer to"} its final request at ${last.at}); check the account, then post again with the confirmation that it is not there`;
  }
  return null;
};

/** A day file's candidates, in label order. */
export const LABELS = ["A", "B", "C"];

/**
 * Where an item's production stands, derived from its fields. A special
 * item is "picked" until its video is attached, then "attached": it has no
 * list, render or check (attachSpecial). A real-board item is "attached"
 * from the start.
 */
export const STAGES = [
  "picked",
  "directed",
  "rendering",
  "rendered",
  "render-failed",
  "checked",
  "attached",
];
export const stage = (item) =>
  isSpecial(item) || isRealBoard(item)
    ? item.render
      ? "attached"
      : "picked"
    : !item.edl
      ? "picked"
      : !item.render
        ? "directed"
        : !item.render.finishedAt
          ? "rendering"
          : item.render.error
            ? "render-failed"
            : item.check?.ok
              ? "checked"
              : "rendered";

/**
 * Every place a video posts to, in the order a slot posts them.
 * "instagram-story" is the same Instagram account as "instagram" and goes
 * right after the Reel (Nil, 2026-10-29, via Wall Game Growth): it is its
 * own result, so a failed Story never fails the Reel.
 */
export const PLATFORMS = [
  "x",
  "youtube",
  "tiktok",
  "instagram",
  "instagram-story",
  "facebook",
  "bluesky",
  "threads",
];

/** The UTC day of an instant, as YYYY-MM-DD. */
export const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class StepRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "StepRefused";
  }
}

const refuse = (message) => {
  throw new StepRefused(message);
};

/** Write a file so that a reader sees the old bytes or the new ones. */
export const writeAtomic = (path, text) => {
  const scratch = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(scratch, text);
  renameSync(scratch, path);
};

/** The stages a new list may replace, and an item may be dropped in. */
const SETTLED = ["picked", "directed", "rendered", "render-failed", "checked"];
/** The stages a special item may be dropped in: all of its stages. */
const SPECIAL_SETTLED = ["picked", "attached"];

/**
 * Refuse a step of the edit list and the 4090 (direct, render, preview,
 * lint, a capture, check) on a special item: it has none of them.
 */
export const gameOnly = (item, step) => {
  if (isRealBoard(item)) {
    refuse(
      `a real-board item has no game and no edit list: ${step} works only on a game item`,
    );
  }
  if (isSpecial(item)) {
    refuse(
      `a special item has no edit list: ${step} works only on a game item. ${item.id} gets its video from crew.mjs special --item ${item.id} --video <mp4> --sources <file> --screen <mp4>`,
    );
  }
};

/**
 * Why `script` cannot be the passed script of a special item, or null: the
 * render vet takes its checks from the script's VET CHECKS section
 * (vetChecks), as a special item has no game to check against.
 */
const specialScriptProblem = (item, script) =>
  isSpecial(item) && !vetChecks(script)
    ? `${item.id} is a special item: its script needs a section that starts with a line "VET CHECKS" (or a markdown heading "## VET CHECKS") and lists what the vet checks (crew.mjs vet-prompt reads it)`
    : null;

/** Nil's review actions (review.mjs), and the state each one leaves. */
export const REVIEW_ACTIONS = ["approve", "discard", "revise"];
const AFTER_REVIEW = {
  approve: "approved",
  discard: "discarded",
  revise: "draft",
};
/** Nil's notes on one action, at most. */
const NOTES_MAX = 4000;
/** The review target when queue.json sets none (Growth, 2026-10-28). */
export const DEFAULT_REVIEW_TARGET = 3;
const REVIEW_TARGET_MAX = 50;

/** copy.mjs's hash of a block (review() names its argument copySha256). */
const blockSha256 = copySha256;

/** The sha256 of a file's bytes. */
const fileSha256 = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

/** A vet's reviewer, at most (one line). */
const VET_REVIEWER_MAX = 100;

/**
 * The latest independent review (`vet`) of the item's current video, or
 * null. An item from before vets has no `vets` field: none.
 */
export const currentVet = (item) =>
  (item.vets ?? []).findLast(
    (v) => v.videoSha256 === item.render?.video?.sha256,
  ) ?? null;

/** A script, at most (about 60 lines of text, with room to spare). */
export const SCRIPT_MAX = 20_000;

/**
 * The script review that lets the item render (Nil, 2026-10-29: "first
 * scripting the video ... make sure it's narratively sound first. then
 * implement"; SCRIPT.md): the latest one recorded since the item's pick or
 * its last revise, or null. A revise asks for a new story, so the reviews
 * before it no longer count.
 */
export const currentScriptReview = (item) => {
  const revisedAt =
    item.reviews?.findLast((r) => r.action === "revise")?.at ?? "";
  return (item.scriptReviews ?? []).findLast((r) => r.at > revisedAt) ?? null;
};

/**
 * The script review that the item's current render passed under (startRender
 * pins it), or null for a render from before phase 1. The render vet checks
 * the video against this script, not against a review recorded later
 * (Video Reviewer 2, 2026-10-29).
 */
export const renderScriptReview = (item) => {
  const pin = item.render?.scriptReview;
  return (
    (pin &&
      // A fail of the same script in the same ms has the same at and
      // hash; the render passed under a pass, the latest such one.
      (item.scriptReviews ?? []).findLast(
        (r) =>
          r.verdict === "pass" &&
          r.at === pin.at &&
          r.scriptSha256 === pin.scriptSha256,
      )) ??
    null
  );
};

/**
 * The script text of `review` as the video tells it: the review's own
 * script, or its latest text fix (recordScriptFix) when a lint-forced
 * change came after the review (Wall Game Director, 2026-10-30: a
 * caption's 7th token). `fix` is that fix, or null.
 * @returns {{ script: string, scriptSha256: string, fix: object | null }}
 */
export const scriptText = (review) => {
  const fix = review.fixes?.at(-1) ?? null;
  return fix
    ? { script: fix.script, scriptSha256: fix.scriptSha256, fix }
    : { script: review.script, scriptSha256: review.scriptSha256, fix: null };
};

/**
 * A script review recorded after the render was asked: the video tells an
 * older story, so it does not go to Nil until it is rendered again. A text
 * fix of a review is not a review: it changes no story.
 */
export const scriptAfterRender = (item) =>
  (item.scriptReviews ?? []).some((r) => r.at > item.render?.requestedAt);

/**
 * The states of an item whose game another item may carry over: a posted
 * game is done (ONE_POST_STATES).
 */
const CARRY_FROM = ["discarded"];

export const openStore = (dataDir) => {
  const root = join(dataDir, "daily");
  const dirs = {
    root,
    cycles: join(root, "cycles"),
    videos: join(root, "videos"),
    requests: join(root, "requests"),
    work: join(root, "work"),
    // One file per video item (the review queue).
    items: join(root, "items"),
  };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  /** Live captures per UTC day and game: each one is a production view. */
  const rendersFile = join(root, "renders.json");

  /**
   * The post log. Wall Game Growth reads the live file; a dry run writes the
   * same row to the second file, so the two are never mixed and the reader of
   * the live file needs no filter.
   */
  const postLog = {
    live: join(root, "post-log.jsonl"),
    dryRun: join(root, "post-log.dry-run.jsonl"),
  };
  /**
   * Nil's feedback, one line each: his review actions (review()), and
   * before them his answers to the daily asks.
   */
  const feedbackLog = join(root, "feedback.jsonl");

  const cyclePath = (day) => {
    if (!DAY.test(day)) refuse(`not a day: ${day}`);
    return join(dirs.cycles, `${day}.json`);
  };

  const days = () =>
    readdirSync(dirs.cycles)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .filter((d) => DAY.test(d))
      .sort();

  // Once, at start-up: a version 1 file becomes candidate A, and a version
  // 2 file gets music cue lists.
  for (const day of days()) {
    const path = cyclePath(day);
    const old = JSON.parse(readFileSync(path, "utf8"));
    if (old.version === VERSION) continue;
    const from = old.version === 2 ? 2 : 1;
    const kept = join(dirs.cycles, `${day}.v${from}.json`);
    if (!existsSync(kept)) writeAtomic(kept, readFileSync(path, "utf8"));
    const v2 = from === 2 ? old : migrateV1(old);
    writeAtomic(path, JSON.stringify(migrateV2(v2), null, 2));
  }
  // The post log's rows name the tracks the video played, in order; a row
  // from before the cues names one track as a string.
  for (const file of Object.values(postLog)) {
    const rows = readPostLog(file);
    if (!rows.some((r) => typeof r.music === "string")) continue;
    const kept = file.replace(/\.jsonl$/, ".v2.jsonl");
    if (!existsSync(kept)) writeAtomic(kept, readFileSync(file, "utf8"));
    writeAtomic(
      file,
      rows
        .map((r) =>
          JSON.stringify(
            typeof r.music === "string" ? { ...r, music: [r.music] } : r,
          ),
        )
        .join("\n") + "\n",
    );
  }

  const itemPath = (id) => {
    if (!ITEM_ID.test(id)) refuse(`not an item id: ${id}`);
    return join(dirs.items, `${id}.json`);
  };
  const readItem = (id) => {
    const path = itemPath(id);
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  };
  const writeItem = (item) =>
    writeAtomic(itemPath(item.id), JSON.stringify(item, null, 2));

  // Once, at start-up: each candidate of each day file becomes a video item
  // (itemFromDay). The day files stay as they are, as history. An item that
  // exists is never written again here, so a second start changes nothing.
  for (const day of days()) {
    const record = JSON.parse(readFileSync(cyclePath(day), "utf8"));
    for (const label of Object.keys(record.cands)) {
      if (!existsSync(itemPath(itemId(day, label)))) {
        writeItem(itemFromDay(record, label));
      }
    }
  }
  // The day files' view counts start the per-day count file.
  {
    const counts = existsSync(rendersFile)
      ? JSON.parse(readFileSync(rendersFile, "utf8"))
      : {};
    const missing = days().filter((d) => counts[d] === undefined);
    for (const day of missing) {
      counts[day] = JSON.parse(readFileSync(cyclePath(day), "utf8")).renders;
    }
    if (missing.length || !existsSync(rendersFile)) {
      writeAtomic(rendersFile, JSON.stringify(counts, null, 2));
    }
  }

  /** Every item, or those in `states`; oldest createdAt first, then id. */
  const items = ({ states } = {}) =>
    readdirSync(dirs.items)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(dirs.items, f), "utf8")))
      .filter((it) => !states || states.includes(it.state))
      .sort((a, b) =>
        a.createdAt === b.createdAt
          ? a.id < b.id
            ? -1
            : 1
          : a.createdAt < b.createdAt
            ? -1
            : 1,
      );

  /**
   * Whether the item's video has, or had, the sha256 `sha`: its current
   * render, or an older one that a vet or one of Nil's reviews names (only
   * the latest render file is kept).
   */
  const hadVideo = (it, sha) =>
    it.render?.video?.sha256 === sha ||
    (it.vets ?? []).some((v) => v.videoSha256 === sha) ||
    (it.reviews ?? []).some((r) => r.videoSha256 === sha);

  /** The id of the item that has or had this video, or null. Posted or not. */
  const storedVideoOf = (sha) =>
    items().find((it) => hadVideo(it, sha))?.id ?? null;

  const read = (day) => {
    const path = cyclePath(day);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf8"));
  };

  /** The queue's settings: {reviewTarget}. */
  const queueFile = join(root, "queue.json");
  const readQueue = () => ({
    reviewTarget: DEFAULT_REVIEW_TARGET,
    ...(existsSync(queueFile)
      ? JSON.parse(readFileSync(queueFile, "utf8"))
      : {}),
  });

  const needItem = (id) => readItem(id) ?? refuse(`there is no item ${id}`);

  /** Refuse a step unless the item's production stage is one of `stages`. */
  const expectStage = (item, stages, step) => {
    const now = stage(item);
    if (!stages.includes(now)) {
      refuse(
        `${step} needs ${item.id} ${stages.join(" or ")}, but it is ${now}`,
      );
    }
  };

  /**
   * Live captures of a game today (UTC), over every item. A lab game has no
   * page on the site: its capture reads its file, so it makes no view and
   * none is counted (lab-game.mjs).
   */
  const viewsToday = (gameId) => {
    if (isLabGame(gameId)) return 0;
    const counts = JSON.parse(readFileSync(rendersFile, "utf8"));
    return counts[utcDay()]?.[gameId] ?? 0;
  };
  /**
   * Takes back a view that countView counted for a job that stopped before
   * the 4090 started it (a speech, send or start fault): the game's page was
   * never opened, so the site counted nothing (6rF9, 2026-12-20: a speech
   * time-out counted a view that never happened). `day` is the UTC day the
   * view was counted on.
   */
  const uncountView = (gameId, day) => {
    if (isLabGame(gameId)) return;
    const counts = JSON.parse(readFileSync(rendersFile, "utf8"));
    const n = counts[day]?.[gameId] ?? 0;
    if (n < 1) return;
    counts[day] = { ...counts[day], [gameId]: n - 1 };
    writeAtomic(rendersFile, JSON.stringify(counts, null, 2));
  };
  const countView = (gameId) => {
    if (isLabGame(gameId)) return;
    const counts = JSON.parse(readFileSync(rendersFile, "utf8"));
    const day = utcDay();
    counts[day] = {
      ...counts[day],
      [gameId]: (counts[day]?.[gameId] ?? 0) + 1,
    };
    writeAtomic(rendersFile, JSON.stringify(counts, null, 2));
  };

  /**
   * The one way to change an item: refuses unless its state is one of
   * `expectStates`, then `mutate(item)` changes it in place (and may refuse
   * before anything is written); the change is stamped, logged as the event
   * `what` (a text, or a function of the changed item) and written
   * atomically. The poster's transitions (posting, posted, post-failed,
   * posts{}) use it from their own module; the review routes never write
   * those.
   * @param {string} id
   * @param {string[]} expectStates
   * @param {(item: any) => void} mutate
   * @param {string | ((item: any) => string)} what
   */
  const updateItem = (id, expectStates, mutate, what) => {
    const item = needItem(id);
    const step = typeof what === "string" ? what : "this step";
    if (!expectStates.includes(item.state)) {
      refuse(
        `${id} is ${item.state}; ${step} needs ${expectStates.join(" or ")}`,
      );
    }
    mutate(item);
    // A typo in a state would write an item that no list, count or queue
    // shows, and a changed id would write a second file (Video Reviewer 2,
    // 2026-10-28): refused, and nothing is written.
    if (!ITEM_STATES.includes(item.state)) {
      refuse(`${step} left ${id} in an unknown state: ${item.state}`);
    }
    if (item.id !== id) refuse(`${step} changed the item's id to ${item.id}`);
    const utc = new Date().toISOString();
    item.updatedAt = utc;
    item.events = [
      ...item.events,
      { utc, what: typeof what === "string" ? what : what(item) },
    ];
    writeItem(item);
    return item;
  };

  /** Why the item's block cannot go to review, or null. */
  const staleCopy = (item) => {
    // A real-board item's video, block and approval came together, with no
    // review by us.
    if (isRealBoard(item)) return null;
    const vet = currentVet(item);
    if (vet?.verdict !== "pass") {
      return vet
        ? `the independent review of ${item.id}'s video by ${vet.reviewer} at ${vet.at} failed; re-direct, or vet the video again`
        : `${item.id}'s video has no independent review (crew.mjs vet --item ${item.id})`;
    }
    if (!item.copy) {
      return `${item.id} has no copy block from Wall Game Growth (crew.mjs copy --item ${item.id})`;
    }
    if (item.copy.forVideoSha256 !== item.render?.video?.sha256) {
      return `${item.id}'s copy block was written for another video (${String(item.copy.forVideoSha256).slice(0, 12)}, now ${String(item.render?.video?.sha256).slice(0, 12)}); get a new block from Wall Game Growth`;
    }
    const revise = item.reviews.filter((r) => r.action === "revise").at(-1);
    if (revise && !(item.copy.storedAt > revise.at)) {
      return `Nil asked for a revision at ${revise.at}; the block must come after it: get a new block from Wall Game Growth`;
    }
    return null;
  };

  /**
   * The other items of `item`'s game that are not discarded: pick refuses
   * a game by it (postOfGame), and the review page names them (review.mjs
   * versionLine). `shown` is the state as the page says it (reviewState
   * for a finished item).
   */
  const sameGame = (item) =>
    items()
      .filter(
        (o) =>
          o.gameId === item.gameId &&
          o.id !== item.id &&
          o.state !== "discarded",
      )
      .map((o) => ({
        id: o.id,
        state: o.state,
        shown: (reviewState(o) ?? o.state).replace("-", " "),
      }));

  /** The other item of the game that posts, may post or did post, or null. */
  const postOfGame = (item) =>
    sameGame(item).find((o) => ONE_POST_STATES.includes(o.state)) ?? null;

  /**
   * Why Nil may not approve the item as it is, or null: another video of
   * its game posts, or its render plays a track that may not play. The
   * review page disables Approve with this text; review() refuses with it.
   */
  const approveProblem = (item) => {
    // A special item is the one exception: it shows a posted video of its
    // game (pickSpecial).
    // A special item's sounds and music are its posted item's (review.mjs
    // soundsItem): with that item gone, Nil's ask cannot name its
    // claim-risk sounds (VR1 183 N1).
    if (isSpecial(item) && !readItem(item.source.specialFrom)) {
      return `the posted item it shows (${item.source.specialFrom}) is missing, so its claim-risk sounds cannot be named`;
    }
    const other = isSpecial(item) ? null : postOfGame(item);
    if (other) {
      return `another video of this game is ${other.state} (${other.id}): ${other.state === "approved" ? "withdraw it, or discard this one" : "only one video of a game posts; discard this one"}`;
    }
    const music = musicProblem(item);
    if (music) return `${music}: re-direct with a track that may play`;
    return null;
  };

  /**
   * Write a new draft item of `kind` (ITEM_KINDS). Its id is v-<UTC day>-<n>,
   * the day's next number (an item migrated from a day file has a letter
   * instead). `what` is its first event. `fill` sets more of the item before
   * it is written; when it throws, there is no item.
   */
  const newItem = ({
    kind,
    candidate,
    style,
    styleVersion,
    source,
    what,
    fill = () => undefined,
  }) => {
    const now = new Date().toISOString();
    const day = utcDay();
    const taken = readdirSync(dirs.items)
      .map((f) => f.match(/^v-(\d{4}-\d{2}-\d{2})-(\d+)\.json$/))
      .filter((m) => m && m[1] === day)
      .map((m) => Number(m[2]));
    const item = {
      version: ITEM_VERSION,
      id: itemId(day, String(Math.max(0, ...taken) + 1)),
      kind,
      createdAt: now,
      updatedAt: now,
      // A real-board item has no game.
      gameId: candidate?.gameId ?? null,
      source,
      candidate,
      style,
      // The on-video caption style at pick time (candidate.mjs).
      styleVersion,
      edl: null,
      render: null,
      check: null,
      caption: null,
      payoff: null,
      copy: null,
      state: "draft",
      reviews: [],
      approval: null,
      posts: {},
      events: [{ utc: now, what }],
    };
    fill(item);
    writeItem(item);
    return item;
  };

  const api = {
    dirs,
    postLog,
    feedbackLog,
    rendersFile,
    read,
    days,

    /** One item, or null. */
    item: readItem,
    items,

    /** The one way to change an item (see above). */
    updateItem,

    /**
     * Approved items that are not held (isHeld), oldest approval first (then
     * id): the post queue, which every slot and the poster read.
     */
    approvedQueue: () =>
      items({ states: ["approved"] })
        .filter((it) => !isHeld(it))
        .sort((a, b) =>
          a.approval.at === b.approval.at
            ? a.id < b.id
              ? -1
              : 1
            : a.approval.at < b.approval.at
              ? -1
              : 1,
        ),

    /** Approved items that are held: they stay approved and do not post. */
    held: () => items({ states: ["approved"] }).filter(isHeld),

    /** Items whose post failed; Growth retries them by hand. */
    postFailed: () => items({ states: ["post-failed"] }),

    /** How many items are in each state (and in review), for the status. */
    counts: () => {
      const all = items();
      const n = (pred) => all.filter(pred).length;
      const lastAction = (it) => it.reviews.at(-1)?.action;
      return {
        draft: n((it) => it.state === "draft" && lastAction(it) !== "revise"),
        revise: n((it) => it.state === "draft" && lastAction(it) === "revise"),
        finished: n((it) => it.state === "finished"),
        inReview: n((it) => reviewState(it) === "in-review"),
        waitingCopy: n((it) => reviewState(it) === "waiting-copy"),
        approved: n((it) => it.state === "approved"),
        held: n(isHeld),
        posting: n((it) => it.state === "posting"),
        postFailed: n((it) => it.state === "post-failed"),
        posted: n((it) => it.state === "posted"),
        discarded: n((it) => it.state === "discarded"),
      };
    },
    staleCopy,

    /**
     * The other items of the same game that are not discarded: pick and the
     * review page name them. Only one of them may post (ONE_POST_STATES).
     */
    sameGame,
    approveProblem,

    /** Items in review, oldest first: the order Nil reviews them in. */
    inReview: () =>
      items({ states: ["finished"] }).filter(
        (it) => reviewState(it) === "in-review",
      ),

    /** Nil's newest review action over every item ({...review, itemId}), or null. */
    lastReview: () =>
      items()
        .flatMap((it) => it.reviews.map((r) => ({ ...r, itemId: it.id })))
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
        .at(-1) ?? null,

    /** The queue's settings (queue.json): {reviewTarget}. */
    queue: readQueue,

    /**
     * How many items Growth wants in review (Growth, 2026-10-28: it starts
     * at 3 and grows to 10). Set by Growth or the director with crew.mjs
     * queue --review-target N; no code change retunes it.
     */
    setReviewTarget(n) {
      if (!Number.isInteger(n) || n < 1 || n > REVIEW_TARGET_MAX) {
        refuse(
          `the review target is a whole number from 1 to ${REVIEW_TARGET_MAX}`,
        );
      }
      writeAtomic(
        queueFile,
        JSON.stringify({ ...readQueue(), reviewTarget: n }, null, 2),
      );
      return readQueue();
    },

    /**
     * One of Nil's review actions on an item in review. `videoSha256` and
     * `copySha256` are what his page showed: the action is refused unless
     * they are the item's video and block now, so he never approves a newer
     * render or block than he saw. Discard and revise need notes. Approve
     * binds the content (the video's and the block's hashes), not the
     * posting modes: the platforms are the ones live at its slot. Every
     * action is a feedback row, notes word for word. Only the states
     * approved, discarded and draft are written here; the poster's states
     * and posts{} never are.
     */
    review(
      id,
      {
        action,
        notes,
        videoSha256,
        copySha256,
        by,
        memberId,
        askId = null,
        fixed = null,
        readBy = null,
      },
    ) {
      if (!REVIEW_ACTIONS.includes(action)) {
        refuse(`a review action is ${REVIEW_ACTIONS.join(", ")}`);
      }
      if (fixed && action !== "approve") {
        refuse("only an approval comes from a revise's words (approveFixed)");
      }
      if (typeof notes !== "string" || notes.length > NOTES_MAX) {
        refuse(`the notes are a text of at most ${NOTES_MAX} characters`);
      }
      // The same rule as the review page's card (review.mjs REVIEW_PAGE,
      // b.onclick), which checks it before it sends: change both together.
      if (action !== "approve" && !notes.trim()) {
        refuse(
          `${action} needs notes: tell the director ${action === "revise" ? "what to change" : "why"}`,
        );
      }
      let row = null;
      const item = updateItem(
        id,
        ["finished"],
        (it) => {
          if (reviewState(it) !== "in-review") {
            refuse(`${id} is not in review: ${staleCopy(it)}`);
          }
          if (videoSha256 !== it.render.video.sha256) {
            refuse(
              `${id} has a new video since the page showed it; reload the page`,
            );
          }
          if (copySha256 !== blockSha256(it.copy.block)) {
            refuse(
              `${id} has a new copy block since the page showed it; reload the page`,
            );
          }
          // Only one video of a game posts, and only with music that may
          // play.
          const problem = action === "approve" ? approveProblem(it) : null;
          if (problem) refuse(problem);
          // The bytes Nil approves are the bytes that post: the file must
          // still be the record's video.
          if (
            action === "approve" &&
            fileSha256(it.render.video.path) !== videoSha256
          ) {
            refuse(
              `${id}'s video file is not the one in its record; tell the director`,
            );
          }
          const at = new Date().toISOString();
          it.reviews = [
            ...it.reviews,
            {
              action,
              notes,
              by,
              memberId,
              at,
              videoSha256,
              copySha256,
              // His answer to the app's ask (review-asks.mjs), or null for
              // the review page.
              ...(askId ? { askId } : {}),
              // An approval from his revise's own words (approveFixed).
              ...(fixed ? { fixed } : {}),
              // His own words on an ask, read as this action by the
              // director (review-asks.mjs applyUnclearAnswer).
              ...(readBy ? { readBy } : {}),
            },
          ];
          it.state = AFTER_REVIEW[action];
          if (action === "approve") {
            it.approval = {
              videoSha256,
              copySha256,
              by,
              at,
              ...(fixed ? { fixed } : {}),
            };
          }
          row = {
            utc: at,
            itemId: id,
            gameId: it.gameId,
            // A special item has no list.
            edlSha256: isSpecial(it) ? null : it.edl.sha256,
            videoSha256,
            copySha256,
            action,
            notes,
            by,
            ...(askId ? { askId } : {}),
            ...(fixed ? { fixed } : {}),
            ...(readBy ? { readBy } : {}),
          };
        },
        `${action} by ${by}${askId ? ` (ask ${askId})` : ""}${fixed ? `, from his revise's words (ask ${fixed.askId})` : ""}${readBy ? `, his words read by ${readBy}` : ""}`,
      );
      appendFileSync(feedbackLog, JSON.stringify(row) + "\n");
      return item;
    },

    /**
     * Nil takes back an approval that no slot took yet (Wall Game Director,
     * 2026-10-28: Approve is one tap, so a mis-tap on a phone must be
     * fixable without a confirm dialog). The item is finished again with
     * the same video and block, so it is in review again. Notes are
     * optional. A feedback row like the other actions. Once a slot took
     * the item (posting, posted, post-failed), it is refused.
     */
    withdraw(id, { notes, by, memberId }) {
      if (typeof notes !== "string" || notes.length > NOTES_MAX) {
        refuse(`the notes are a text of at most ${NOTES_MAX} characters`);
      }
      const now = needItem(id).state;
      if (now !== "approved") {
        refuse(
          ["posting", "posted", "post-failed"].includes(now)
            ? `a slot took ${id} already (${now}): it can no longer be withdrawn`
            : `${id} is ${now}; only an approved item is withdrawn`,
        );
      }
      let row = null;
      const item = updateItem(
        id,
        ["approved"],
        (it) => {
          const at = new Date().toISOString();
          const { videoSha256, copySha256 } = it.approval;
          it.reviews = [
            ...it.reviews,
            {
              action: "withdraw",
              notes,
              by,
              memberId,
              at,
              videoSha256,
              copySha256,
            },
          ];
          // A real-board item has no review to go back to: a new item, with
          // a new yes, brings its video back.
          it.state = isRealBoard(it) ? "discarded" : "finished";
          it.approval = null;
          row = {
            utc: at,
            itemId: id,
            gameId: it.gameId,
            // Only a game item has a list.
            edlSha256: it.edl?.sha256 ?? null,
            videoSha256,
            copySha256,
            action: "withdraw",
            notes,
            by,
          };
        },
        `withdraw by ${by}`,
      );
      appendFileSync(feedbackLog, JSON.stringify(row) + "\n");
      return item;
    },

    /**
     * A new game item for the director: a game from a candidate report, or
     * the game of an earlier item that Nil discarded (carry-over,
     * `source.carriedFrom`). A game with an item that posts, may post or
     * did post is refused (postOfGame); only a special item skips that
     * (pickSpecial).
     */
    pick({ candidate, style, styleVersion, source }) {
      const posts = postOfGame({ gameId: candidate.gameId, id: null });
      if (posts) {
        refuse(
          `another video of ${candidate.gameId} is ${posts.state} (${posts.id}): only one video of a game posts${posts.state === "approved" ? "; Nil may withdraw it on /review" : ""}`,
        );
      }
      if (source.carriedFrom !== undefined) {
        const old = needItem(source.carriedFrom);
        if (!CARRY_FROM.includes(old.state)) {
          refuse(
            `${old.id} is ${old.state}: carry over only an item that is ${CARRY_FROM.join(" or ")}; work on ${old.id} itself`,
          );
        }
      }
      return newItem({
        kind: "game",
        candidate,
        style,
        styleVersion,
        source,
        what: `picked ${candidate.gameId}${source.carriedFrom ? ` (carried over from ${source.carriedFrom})` : ""}`,
      });
    },

    /**
     * A new special item (ITEM_KINDS): a draft tied to the game of `from`,
     * a posted item, whose video the special one shows. It skips the rule
     * that one video of a game posts (pick, approveProblem): the posted
     * video is its content. Its game, candidate and style are `from`'s.
     * Then, as any item: its script and script review (phase 1), and its
     * video comes in by attachSpecial (phase 2).
     */
    pickSpecial(from) {
      const old = needItem(from);
      if (old.state !== "posted") {
        refuse(
          `${old.id} is ${old.state}: a special item shows a posted video, so it comes from an item that is posted`,
        );
      }
      return newItem({
        kind: "special",
        candidate: old.candidate,
        style: old.style,
        styleVersion: old.styleVersion,
        source: { specialFrom: old.id },
        what: `picked ${old.gameId} as a special item of the posted ${old.id}`,
      });
    },

    /**
     * A special item's video (phase 2): the MP4 at `video` is copied into
     * the app's videos, and the copy is the item's video only when its
     * sha256 is the source file's. `sources` is a text file that names
     * where each part of the video comes from; its text is kept. The same
     * gate as startRender: the latest script review since the pick or Nil's
     * last revise passed. No edit list, no lint, no 4090 render, no contact
     * sheet: the item is finished at once, and its own vet (recordVet) is
     * what lets it into review (reviewState). A new video replaces the old
     * one before Nil's review, as a new render does. `screen` is the game
     * video the special's screen plays: the app hashes that file itself
     * and refuses a stored item video (C102), so the check proves the file
     * and not a typed hash (VR1 216 N1).
     * @param {string} id
     * @param {{ video: string, sources: string, screen: string }} files
     *   absolute paths
     */
    attachSpecial(id, { video, sources, screen }) {
      for (const [name, path] of [
        ["video", video],
        ["sources", sources],
        ["screen", screen],
      ]) {
        if (typeof path !== "string" || !isAbsolute(path)) {
          refuse(`special needs --${name}: the absolute path of a file`);
        }
        if (!existsSync(path) || !statSync(path).isFile()) {
          refuse(`special --${name}: no file ${path}`);
        }
      }
      const sourcesText = readFileSync(sources, "utf8");
      if (!sourcesText.trim()) {
        refuse(
          `special --sources: ${sources} is empty; name where each part of the video comes from`,
        );
      }
      // The game video on the special's screen is a FRESH render on the
      // current renderer, never a stored one (Nil, 2026-12-16, C102: the
      // gym special showed TIG's posted MP4 with the C101 clash "once
      // again"; "make sure this doesn't keep happening"). The special's
      // build reads its screen from this same file.
      let screenFacts;
      try {
        screenFacts = probe(screen);
      } catch (err) {
        refuse(
          `special --screen: ${screen} is not a video that ffprobe reads (${err.message})`,
        );
      }
      const screenSha = fileSha256(screen);
      const stored = storedVideoOf(screenSha);
      if (stored) {
        refuse(
          `special --screen: ${screen} (${screenSha.slice(0, 12)}) is ${stored}'s stored video; the screen plays a fresh render of its list on the current renderer, so that the renderer's fixes reach it (C102)`,
        );
      }
      const sha256 = fileSha256(video);
      let summary = "";
      return updateItem(
        id,
        ["draft", "finished"],
        (item) => {
          if (!isSpecial(item)) {
            refuse(
              `${id} is a game item: its video comes from a 4090 render (crew.mjs render)`,
            );
          }
          const script = currentScriptReview(item);
          if (script?.verdict !== "pass") {
            refuse(
              script
                ? `${id}'s latest script review failed: fix the script, get a new review and record it (crew.mjs script-review) before the video comes in`
                : `${id} has no script review${item.reviews.some((r) => r.action === "revise") ? " since Nil's revise" : ""}: write the script, get it reviewed and record the verdict (crew.mjs script-review) before the video comes in`,
            );
          }
          const at = new Date().toISOString();
          const path = join(
            dirs.videos,
            `${id}-special-${Date.now().toString(36)}.mp4`,
          );
          const scratch = `${path}.${process.pid}.tmp`;
          copyFileSync(video, scratch);
          const copied = fileSha256(scratch);
          if (copied !== sha256) {
            rmSync(scratch, { force: true });
            refuse(
              `special --video: the copy of ${video} has the sha256 ${copied}, not the file's ${sha256}; the file changed during the copy, so nothing is kept`,
            );
          }
          let facts;
          try {
            facts = probe(scratch);
          } catch (err) {
            rmSync(scratch, { force: true });
            refuse(
              `special --video: ${video} is not a video that ffprobe reads (${err.message})`,
            );
          }
          // Every fact is read before the rename, so a refusal leaves no
          // file in videos/ that no item points to (VR1 182 N2).
          const durationSeconds = Number(facts?.duration?.toFixed?.(2));
          if (!(durationSeconds > 0)) {
            rmSync(scratch, { force: true });
            refuse(
              `special --video: ffprobe gives ${video} no length, so nothing is kept`,
            );
          }
          // The screen's game video is copied next to the special's video,
          // so a later vet can still compare the TV with it when the
          // working file has moved or gone (VR1 217 N1).
          const screenPath = path.replace(/\.mp4$/, "-screen.mp4");
          const screenScratch = `${screenPath}.${process.pid}.tmp`;
          copyFileSync(screen, screenScratch);
          const screenCopied = fileSha256(screenScratch);
          if (screenCopied !== screenSha) {
            rmSync(scratch, { force: true });
            rmSync(screenScratch, { force: true });
            refuse(
              `special --screen: the copy of ${screen} has the sha256 ${screenCopied}, not the file's ${screenSha}; the file changed during the copy, so nothing is kept`,
            );
          }
          renameSync(scratch, path);
          renameSync(screenScratch, screenPath);
          item.state = "finished";
          // The fields a render has, so every reader of a video (the vet,
          // the review, the post and its log row) reads it as one; what a
          // special item does not have is null.
          item.render = {
            jobId: null,
            fromCache: false,
            requestedAt: at,
            finishedAt: at,
            error: null,
            ending: null,
            edlSha256: null,
            // The story this video tells (renderScriptReview).
            scriptReview: { at: script.at, scriptSha256: script.scriptSha256 },
            video: {
              path,
              bytes: statSync(path).size,
              sha256,
              durationSeconds,
            },
            sources: {
              file: sources,
              sha256: createHash("sha256").update(sourcesText).digest("hex"),
              text: sourcesText,
            },
            // The game video on the screen, hashed by the app (C102): `path`
            // the app's copy, `file` the file it was given.
            screen: {
              path: screenPath,
              file: screen,
              sha256: screenSha,
              durationSeconds: Number(screenFacts?.duration?.toFixed?.(2)),
            },
            sheet: null,
            effect: null,
            sound: null,
            // The composite keeps the posted clip's audio and its music
            // (Video Editor, 2026-11-26), so the license checks of approve
            // and post (blockedMusic) see its tracks.
            music: needItem(item.source.specialFrom).render.music,
            quality: null,
            timeline: null,
            grid: null,
            timings: null,
          };
          summary = `special video attached: ${sha256.slice(0, 12)}, ${durationSeconds} s, from ${video}; finished, and it needs its vet`;
        },
        () => summary,
      );
    },

    /**
     * A new real-board item (ITEM_KINDS): the camera video at `video` with
     * Growth's `block` (copy.mjs, already checked), approved at once by
     * Nil's yes, which `nilYes` records in Growth's words. So it posts at a
     * slot as any approved item, with no review ask to Nil. The app cannot
     * check the yes; it refuses an item with none.
     * @param {{ video: string, block: any, nilYes: string, by: string }} o
     *   video: an absolute path; by: the agent that took Nil's yes
     */
    addRealBoard({ video, block, nilYes, by }) {
      const yes = String(nilYes ?? "").trim();
      const who = String(by ?? "").trim();
      if (!yes || yes.length > NOTES_MAX) {
        refuse(
          `real-board needs --nil-yes: when and where Nil said yes to this video and text (at most ${NOTES_MAX} characters). Without it nothing posts`,
        );
      }
      if (!who) refuse("real-board needs --by: the agent that took Nil's yes");
      if (typeof video !== "string" || !isAbsolute(video)) {
        refuse("real-board needs --video: the absolute path of a file");
      }
      if (!existsSync(video) || !statSync(video).isFile()) {
        refuse(`real-board --video: no file ${video}`);
      }
      let facts;
      try {
        facts = probe(video);
      } catch (err) {
        refuse(
          `real-board --video: ${video} is not a video that ffprobe reads (${err.message})`,
        );
      }
      const traces = placeTraces(video);
      const problems = [
        ...cameraVideoProblems({ ...facts, bytes: statSync(video).size }),
        // Phones write the GPS position into the file, and it can be Nil's
        // home: these exact bytes go public (Reviewer 1, 2026-12-25).
        ...(traces.length
          ? [`it can tell where it was filmed (${traces.join(", ")})`]
          : []),
      ];
      if (problems.length) {
        refuse(
          `real-board --video: ${problems.join("; ")}. To make the file right: ffmpeg -i IN -map_metadata -1 -vf "scale=1080:-2,format=yuv420p" -c:v libx264 -crf 20 -c:a aac -movflags +faststart OUT.mp4`,
        );
      }
      const sha256 = fileSha256(video);
      // Only a dropped real-board video may come again: this way in must not
      // post a video that Nil discarded or revised (Reviewer 1, 2026-12-25).
      const twin = items().find(
        (it) =>
          hadVideo(it, sha256) &&
          !(isRealBoard(it) && it.state === "discarded"),
      );
      if (twin) {
        refuse(
          `this is a video of ${twin.id} (${twin.state}), so it is no new real-board video`,
        );
      }
      return newItem({
        kind: "real board",
        candidate: null,
        style: "real-board",
        styleVersion: null,
        source: { file: video },
        what: `real-board video ${sha256.slice(0, 12)} from ${video}, with Nil's yes as ${who} wrote it: ${yes}`,
        fill: (item) => {
          const at = item.createdAt;
          const path = join(dirs.videos, `${item.id}-real-board.mp4`);
          const scratch = `${path}.${process.pid}.tmp`;
          copyFileSync(video, scratch);
          if (fileSha256(scratch) !== sha256) {
            rmSync(scratch, { force: true });
            refuse(
              `real-board --video: ${video} changed during the copy, so nothing is kept`,
            );
          }
          renameSync(scratch, path);
          // The fields of a render that the post and its log row read.
          item.render = {
            jobId: null,
            requestedAt: at,
            finishedAt: at,
            error: null,
            ending: null,
            edlSha256: null,
            video: {
              path,
              bytes: statSync(path).size,
              sha256,
              durationSeconds: Number(facts.duration.toFixed(2)),
            },
            sheet: null,
            effect: null,
            sound: null,
            music: [],
          };
          item.copy = {
            block,
            sha256: copySha256(block),
            forVideoSha256: sha256,
            storedAt: at,
          };
          item.approval = {
            videoSha256: sha256,
            copySha256: copySha256(block),
            by: `Nil, through ${who}`,
            at,
            nilYes: yes,
          };
          item.state = "approved";
        },
      });
    },

    /**
     * The director's edit decision list for an item: `edl` is the validated
     * document and `text` the exact bytes the renderer will read. A new list
     * replaces the render made from the old one, and a finished item goes
     * back to draft: its next render and check finish it again.
     */
    /**
     * `needsPawnArt`: the list's lint found that the game's capture has
     * no pawn art, which a reactor of the list shows (routes.mjs lintGate):
     * its render captures live while the 4090's capture has none.
     * @param {string} id
     * @param {{ edl: any, text: string, changed?: any, summary: unknown[], needsPawnArt: boolean }} list
     *   `changed`: after Nil's Revise, { what }: one line of what the
     *   list changed, which his next ask shows; else null
     */
    direct(id, { edl, text, changed = null, summary, needsPawnArt }) {
      const sha = createHash("sha256").update(text).digest("hex");
      return updateItem(
        id,
        ["draft", "finished"],
        (item) => {
          gameOnly(item, "direct");
          expectStage(item, SETTLED, "direct");
          item.state = "draft";
          item.edl = {
            doc: edl,
            text,
            sha256: sha,
            summary,
            needsPawnArt,
            changed,
            directedAt: new Date().toISOString(),
          };
          item.render = null;
          item.check = null;
          item.caption = edl.caption ?? null;
          item.payoff = edl.payoff ?? null;
        },
        `directed (edl ${sha.slice(0, 12)})`,
      );
    },

    /**
     * A live render loads the game's replay page once, which adds one view
     * to the real game (GET /api/games/:id). A second live render of the
     * same game on the same UTC day (renders.json, over every item) is
     * therefore refused unless it is asked for by name. A render
     * `fromCache` reads the capture that a live render saved on the 4090:
     * no view, so no count and no refusal.
     */
    startRender(id, jobId, { force = false, fromCache = false } = {}) {
      return updateItem(
        id,
        ["draft"],
        (item) => {
          gameOnly(item, "render");
          expectStage(item, ["directed", "render-failed"], "render");
          // Phase 1 before phase 2 (SCRIPT.md): no render of a story that
          // no fresh reviewer passed. Previews, quick looks and lints may
          // run before it.
          const script = currentScriptReview(item);
          if (script?.verdict !== "pass") {
            refuse(
              script
                ? `${id}'s latest script review failed: fix the script, get a new review and record it (crew.mjs script-review) before you render`
                : `${id} has no script review${item.reviews?.some((r) => r.action === "revise") ? " since Nil's revise" : ""}: write the script (crew.mjs script), get it reviewed (script-review-prompt) and record the verdict (script-review) before you render`,
            );
          }
          const before = viewsToday(item.gameId);
          if (!fromCache && before > 0 && !force) {
            refuse(
              `${item.gameId} was already rendered ${before} time(s) today, and each render adds one view to the real game; pass force to render it again`,
            );
          }
          if (!fromCache) countView(item.gameId);
          item.render = {
            jobId,
            fromCache,
            requestedAt: new Date().toISOString(),
            finishedAt: null,
            error: null,
            // The director's ending (edl.mjs requires one).
            ending: item.edl.doc.ending,
            edlSha256: item.edl.sha256,
            // The story this render tells (renderScriptReview).
            scriptReview: { at: script.at, scriptSha256: script.scriptSha256 },
            video: null,
            sheet: null,
            effect: null,
            sound: null,
            music: null,
            quality: null,
          };
        },
        `render ${jobId} queued (${fromCache ? "from the capture" : "live capture"})`,
      );
    },

    /**
     * A capture-only job (crew.mjs lint --capture): the 4090 captures the
     * item's game live for a lint and saves the capture, so the first
     * render reads it. Its one view is counted here, under the same rule
     * as a live render's: a second live capture of the game the same UTC
     * day needs `force`. Only before the item's first video: a rendered
     * item's game has its capture. The item itself does not change, but
     * for the event.
     */
    countCaptureView(id, lintId, { force = false } = {}) {
      return updateItem(
        id,
        ["draft"],
        (item) => {
          gameOnly(item, "a capture-only job");
          expectStage(
            item,
            ["picked", "directed", "render-failed"],
            "a capture-only job",
          );
          const before = viewsToday(item.gameId);
          if (before > 0 && !force) {
            refuse(
              `${item.gameId} was already captured live ${before} time(s) today, and each live capture adds one view to the real game; pass force to capture it again`,
            );
          }
          countView(item.gameId);
        },
        `live capture for the lint ${lintId} (one view of the game)`,
      );
    },

    /**
     * The view of a capture-only job, taken back: the job stopped before the
     * 4090 started it, so it opened no page (uncountView). `day` is the UTC
     * day countCaptureView counted it on.
     */
    refundCaptureView(id, lintId, day) {
      return updateItem(
        id,
        ["draft"],
        (item) => uncountView(item.gameId, day),
        `no view for the lint ${lintId}: it stopped before the 4090 started it, so its count is taken back`,
      );
    },

    /** The render's result; only for the item's current render. */
    finishRender(id, jobId, outcome) {
      return updateItem(
        id,
        ["draft"],
        (item) => {
          expectStage(item, ["rendering"], "finish render");
          if (item.render.jobId !== jobId) {
            refuse(
              `render ${jobId} is not the current one (${item.render.jobId})`,
            );
          }
          item.render.finishedAt = new Date().toISOString();
          // A render asked from the capture that loaded the replay page
          // after all (`viewed`): its view is counted here.
          if (outcome.viewed && item.render.fromCache) countView(item.gameId);
          // A live render that stopped before the 4090 started it opened
          // no page: the view startRender counted is taken back.
          if (outcome.started === false && !item.render.fromCache) {
            uncountView(item.gameId, utcDay(new Date(item.render.requestedAt)));
          }
          if (outcome.error) {
            item.render.error = outcome.error;
            return;
          }
          item.render.video = outcome.video;
          item.render.sheet = outcome.sheet;
          item.render.effect = outcome.effect;
          item.render.sound = outcome.sound;
          item.render.music = outcome.music;
          item.render.quality = outcome.quality;
          // When and what plays (strips.mjs); null from a kit without it.
          item.render.timeline = outcome.timeline ?? null;
          // The board's cells at rest; null in a style other than wallz,
          // or from a kit without it.
          item.render.grid = outcome.grid ?? null;
          // How long each step took; null from an adapter without it.
          item.render.timings = outcome.timings ?? null;
          // The narrator's lines as they played (narration.mjs
          // narrationRecord): { model, license, voice, lines: [{ ply,
          // text, start, end }] }, or null for a video with no narration.
          // The posters set each platform's AI flag from it (C103).
          item.render.narration = outcome.narration ?? null;
        },
        `render ${jobId} ${outcome.error ? "failed" : "done"}`,
      );
    },

    /**
     * The director looked at the contact sheet: one verdict per still, in
     * the sheet's order, each with what the director saw. Only an item
     * whose every still is ok is finished (Nil, 2026-10-26: each FAHHH and
     * zoom must show the save wall). The measures the app took of the
     * render (quality.mjs) must pass too. A failed check leaves the item a
     * rendered draft; the way on is a new edit list.
     */
    recordCheck(id, { sheetSha256, stills }) {
      let summary = "";
      return updateItem(
        id,
        ["draft"],
        (item) => {
          // A special item has no stills: its vet alone lets it into review.
          gameOnly(item, "check");
          expectStage(item, ["rendered"], "check");
          const sheet = item.render.sheet;
          if (item.check && !item.check.ok) {
            refuse(
              "this render already failed its check; the way on is a new edit list (direct), not a second check",
            );
          }
          if (sheetSha256 !== sheet.sha256) {
            refuse(
              "the check is about another contact sheet than the current render's",
            );
          }
          if (!Array.isArray(stills) || stills.length !== sheet.stills.length) {
            refuse(
              `the sheet has ${sheet.stills.length} stills; the check must give a verdict on each, in order`,
            );
          }
          const verdicts = sheet.stills.map((still, i) => {
            const v = stills[i];
            if (v?.ply !== still.ply || v?.kind !== still.kind) {
              refuse(
                `verdict ${i + 1} is for ply ${v?.ply} ${v?.kind}, but still ${i + 1} is ply ${still.ply} ${still.kind}`,
              );
            }
            if (typeof v.ok !== "boolean")
              refuse(`verdict ${i + 1} needs ok: true or false`);
            const note = String(v.note ?? "").trim();
            if (!note)
              refuse(`verdict ${i + 1} needs a note: what the still shows`);
            return { ...still, ok: v.ok, note: note.slice(0, 300) };
          });
          const quality = item.render.quality;
          if (!quality) {
            refuse(
              "this render has no measures (it finished before the app took them); render again with force",
            );
          }
          const failedMeasures = Object.entries(quality).filter(
            ([, m]) => !m.ok,
          );
          const badStills = verdicts.filter((v) => !v.ok).length;
          const ok = badStills === 0 && failedMeasures.length === 0;
          item.check = {
            sheetSha256,
            ok,
            verdicts,
            quality,
            checkedAt: new Date().toISOString(),
          };
          if (ok) item.state = "finished";
          const failures = [
            ...(badStills ? [`${badStills} of ${verdicts.length} stills`] : []),
            ...failedMeasures.map(([name, m]) => `${name}: ${m.note}`),
          ];
          summary = ok
            ? `contact sheet checked: ${verdicts.length} stills ok; finished`
            : `check failed: ${failures.join("; ")}`;
        },
        () => summary,
      );
    },

    /**
     * Wall Game Growth's copy block for an item's current video, checked by
     * copy.mjs. A new block replaces the old one until Nil approves the
     * item; a render that makes other bytes leaves it stale (reviewState).
     * After the approval only a held copy is replaced (copyHeldReason: the
     * post step passes the item over): the item is finished again, out of
     * the approved queue, and the review asks open a new ask, because Nil's
     * approval binds the block's sha256 (Wall Game PM, 2026-11-22).
     */
    recordCopy(id, copy) {
      let held = null;
      return updateItem(
        id,
        ["draft", "finished", "approved"],
        (item) => {
          if (item.state === "approved") {
            held = copyHeldReason(item);
            if (!held) {
              refuse(
                `${id} is approved, and its copy block passes the copy check: Nil approved that block, so it is not replaced`,
              );
            }
          }
          expectStage(item, ["rendered", "checked", "attached"], "copy");
          // The final video passed a fresh reviewer first (Wall Game
          // Director, 2026-10-28, rule R10).
          if (currentVet(item)?.verdict !== "pass") {
            refuse(
              `${id}: no passing independent review of video ${String(item.render.video.sha256).slice(0, 12)}; the director runs crew.mjs vet`,
            );
          }
          item.copy = {
            block: copy,
            sha256: copySha256(copy),
            forVideoSha256: item.render.video.sha256,
            storedAt: new Date().toISOString(),
          };
          if (held) {
            item.state = "finished";
            item.approval = null;
          }
        },
        () =>
          held
            ? `copy block (${copy.version}) replaces a held copy (${held}); the approval is void, so the item is in review again`
            : `copy block (${copy.version})`,
      );
    },

    /**
     * The independent review of the FINAL video (Wall Game Director,
     * 2026-10-28, rule R10): a fresh reviewer judged the MP4, and the
     * director records who, the verdict and the notes, bound to the video
     * (`copy` needs the latest one for the current video to pass). Only a
     * finished item (its check passed), and only its current video, whose
     * file must still be those bytes. A record, not a message: a fail is
     * the director's working note.
     */
    recordVet(id, { videoSha256, reviewer, verdict, notes }) {
      const who = typeof reviewer === "string" ? reviewer.trim() : "";
      if (!who || /[\r\n]/.test(who) || who.length > VET_REVIEWER_MAX) {
        refuse(
          `vet needs the reviewer: one line of 1 to ${VET_REVIEWER_MAX} characters`,
        );
      }
      if (verdict !== "pass" && verdict !== "fail") {
        refuse("vet needs the verdict: pass or fail");
      }
      if (
        typeof notes !== "string" ||
        !notes.trim() ||
        notes.length > NOTES_MAX
      ) {
        refuse(
          `vet needs notes: what the reviewer checked and found, 1 to ${NOTES_MAX} characters`,
        );
      }
      return updateItem(
        id,
        ["finished"],
        (item) => {
          // Full hashes: a short sha cut to 12 characters looked the same
          // as the current one (board task 9ee04ba4).
          const current = item.render.video.sha256;
          const given = String(videoSha256);
          if (given !== current) {
            refuse(
              given.length < current.length && current.startsWith(given)
                ? `${id}: vet takes the video's full sha256, not a short one: ${current}`
                : `${id}'s current video is ${current}, not ${given}: review the current video`,
            );
          }
          if (fileSha256(item.render.video.path) !== videoSha256) {
            refuse(
              `${id}'s video file is not the one in its record; tell Video Editor (daily app)`,
            );
          }
          // The video must tell the story that passed (renderScriptReview).
          if (scriptAfterRender(item)) {
            refuse(
              `${id}: a script review came after this render, so the video tells an older story: render again from the current script`,
            );
          }
          item.vets = [
            ...(item.vets ?? []),
            {
              at: new Date().toISOString(),
              reviewer: who,
              verdict,
              notes,
              videoSha256,
            },
          ];
        },
        `vet ${verdict} by ${who}`,
      );
    },

    /**
     * The fresh review of the item's script (phase 1, SCRIPT.md): the
     * script's text, the verdict and the notes. A draft only: the story
     * comes before the render. `render` needs the latest one since the
     * pick or the last revise to pass (currentScriptReview).
     */
    recordScriptReview(id, { script, reviewer, verdict, notes }) {
      const who = typeof reviewer === "string" ? reviewer.trim() : "";
      if (!who || /[\r\n]/.test(who) || who.length > VET_REVIEWER_MAX) {
        refuse(
          `script-review needs the reviewer: one line of 1 to ${VET_REVIEWER_MAX} characters`,
        );
      }
      if (verdict !== "pass" && verdict !== "fail") {
        refuse("script-review needs the verdict: pass or fail");
      }
      if (
        typeof script !== "string" ||
        !script.trim() ||
        script.length > SCRIPT_MAX
      ) {
        refuse(`script-review needs the script: 1 to ${SCRIPT_MAX} characters`);
      }
      if (
        typeof notes !== "string" ||
        !notes.trim() ||
        notes.length > NOTES_MAX
      ) {
        refuse(
          `script-review needs notes: what the reviewer checked and found, 1 to ${NOTES_MAX} characters`,
        );
      }
      return updateItem(
        id,
        ["draft"],
        (item) => {
          const special =
            verdict === "pass" ? specialScriptProblem(item, script) : null;
          if (special) refuse(special);
          item.scriptReviews = [
            ...(item.scriptReviews ?? []),
            {
              at: new Date().toISOString(),
              reviewer: who,
              verdict,
              notes,
              script,
              scriptSha256: createHash("sha256").update(script).digest("hex"),
            },
          ];
        },
        `script review ${verdict} by ${who}`,
      );
    },

    /**
     * A text fix of the passed script after its review: the lint forced a
     * text the review saw another way (a caption's 7th token), and the
     * stored script must match the video (Wall Game Director, 2026-10-30).
     * It goes on the current script review, which must have passed, with
     * who made it and the lint line that forced it. It is not a review:
     * the story stays the one the reviewer passed, so a render stays valid
     * (scriptAfterRender) and the render vet reads the fixed text.
     */
    recordScriptFix(id, { script, by, why }) {
      const who = typeof by === "string" ? by.trim() : "";
      if (!who || /[\r\n]/.test(who) || who.length > VET_REVIEWER_MAX) {
        refuse(
          `script-fix needs who made it: one line of 1 to ${VET_REVIEWER_MAX} characters`,
        );
      }
      if (
        typeof script !== "string" ||
        !script.trim() ||
        script.length > SCRIPT_MAX
      ) {
        refuse(`script-fix needs the script: 1 to ${SCRIPT_MAX} characters`);
      }
      if (typeof why !== "string" || !why.trim() || why.length > NOTES_MAX) {
        refuse(
          `script-fix needs why: the lint line that forced the change, 1 to ${NOTES_MAX} characters`,
        );
      }
      return updateItem(
        id,
        ["draft", "finished", "approved"],
        (item) => {
          const review = currentScriptReview(item);
          if (review?.verdict !== "pass") {
            refuse(
              `${id} has no passed script review to fix: a story change needs a new review (crew.mjs script-review)`,
            );
          }
          if (script === scriptText(review).script) {
            refuse(`${id}: the script is the same as the stored one`);
          }
          const special = specialScriptProblem(item, script);
          if (special) refuse(special);
          review.fixes = [
            ...(review.fixes ?? []),
            {
              at: new Date().toISOString(),
              by: who,
              why: why.trim(),
              script,
              scriptSha256: createHash("sha256").update(script).digest("hex"),
            },
          ];
        },
        `script text fix by ${who}`,
      );
    },

    /**
     * Nil's revise asks only for a change of look (a sound, a mark, a
     * place), not of the story: the script that passed before it still
     * tells the video (Wall Game Director, 2026-10-30). Recorded as a pass
     * that carries that review over the revise, with who decided it and
     * why, so `render` and the render vet read the same script, and the
     * director needs no new script review for a look-only revise. A story
     * change still needs one (recordScriptReview). A draft only, after a
     * revise with no script review since.
     */
    recordScriptUnchanged(id, { by, why }) {
      const who = typeof by === "string" ? by.trim() : "";
      if (!who || /[\r\n]/.test(who) || who.length > VET_REVIEWER_MAX) {
        refuse(
          `script-unchanged needs who decided it: one line of 1 to ${VET_REVIEWER_MAX} characters`,
        );
      }
      if (typeof why !== "string" || !why.trim() || why.length > NOTES_MAX) {
        refuse(
          `script-unchanged needs why: why Nil's revise changes no story, 1 to ${NOTES_MAX} characters`,
        );
      }
      return updateItem(
        id,
        ["draft"],
        (item) => {
          const revise = item.reviews?.findLast((r) => r.action === "revise");
          if (!revise) {
            refuse(
              `${id} has no revise from Nil: its script review stands as it is`,
            );
          }
          const since = currentScriptReview(item);
          if (since) {
            refuse(
              `${id} already has a script review since Nil's revise (${since.verdict} by ${since.reviewer}, ${since.at})`,
            );
          }
          // The latest review before the revise, pass or fail: a carry never
          // jumps over a later fail back to an older pass (VR1, review 100
          // N1; Wall Game PM).
          const passed = (item.scriptReviews ?? []).findLast(
            (r) => r.at <= revise.at,
          );
          if (!passed) {
            refuse(
              `${id} has no passed script review before Nil's revise to carry over: write the script and get it reviewed (crew.mjs script-review)`,
            );
          }
          if (passed.verdict !== "pass") {
            refuse(
              `${id}: the last review before the revise failed (${passed.reviewer}, ${passed.at}): write the script and get it reviewed (crew.mjs script-review)`,
            );
          }
          const text = scriptText(passed);
          item.scriptReviews = [
            ...item.scriptReviews,
            {
              at: new Date().toISOString(),
              reviewer: who,
              verdict: "pass",
              notes: `SCRIPT UNCHANGED after Nil's revise of ${revise.at} (${JSON.stringify(revise.notes ?? "")}), decided by ${who}: ${why.trim()}\nIt carries the review ${passed.verdict} by ${passed.reviewer} (${passed.at}); its notes:\n\n${passed.notes}`,
              script: text.script,
              scriptSha256: text.scriptSha256,
              carried: {
                from: passed.at,
                revisedAt: revise.at,
                why: why.trim(),
              },
            },
          ];
        },
        `script unchanged after the revise, by ${who}`,
      );
    },

    /**
     * Nil's yes to a fix of a video he approved and no slot took yet, on an
     * ask of the director (Nil, 2026-12-29, ask 851ca6cb on v-2026-12-26-2:
     * "Fix both, then post it"). It is his revise: the approval of the old
     * video ends, the item is a draft again, and armFixedApproval takes it
     * from there. `words` is his answer, `asked` the ask's own text, which
     * says what he agreed to. review-asks.mjs applyFixYes is the only
     * caller: it reads both from the office's record and checks who asked
     * and who answered.
     * @param {string} id
     * @param {{ askId: string, asked: string, words: string, askedAt: string, memberId: string }} yes
     */
    reviseApproved(id, { askId, asked, words, askedAt, memberId }) {
      const used = items().find((it) =>
        (it.reviews ?? []).some((r) => r.askId === askId),
      );
      if (used) refuse(`ask ${askId} is a review of ${used.id} already`);
      let row = null;
      const item = updateItem(
        id,
        ["approved"],
        (it) => {
          gameOnly(it, "a fix of an approved video");
          if (it.approval.by !== "Nil") {
            refuse(`${id} was approved by ${it.approval.by}, not by Nil`);
          }
          if (askedAt <= it.approval.at) {
            refuse(
              `ask ${askId} was opened at ${askedAt}, before Nil approved this video (${it.approval.at}): it does not ask about a fix of it`,
            );
          }
          const at = new Date().toISOString();
          const { videoSha256, copySha256 } = it.approval;
          const review = {
            action: "revise",
            notes: words,
            by: "Nil",
            askId,
            asked,
            videoSha256,
            copySha256,
          };
          it.reviews = [...it.reviews, { ...review, memberId, at }];
          it.state = AFTER_REVIEW.revise;
          it.approval = null;
          row = {
            utc: at,
            itemId: id,
            gameId: it.gameId,
            edlSha256: it.edl.sha256,
            ...review,
          };
        },
        `revise of the approved video by Nil (his yes on the director's ask ${askId})`,
      );
      appendFileSync(feedbackLog, JSON.stringify(row) + "\n");
      return item;
    },

    /**
     * Nil's "if you just fix those don't need to rerun it by me" in a
     * revise (Nil, 2026-11-01, C41, ask 2ced9ab2 on v-2026-10-31-15): the
     * director arms the approval of the fixed render with that revise's
     * ask. Only when the item's last review is Nil's revise from that ask:
     * store.review and reviseApproved write one only from his own closed
     * ask, after the app checked it in the office's record (review-asks.mjs).
     * Armed, the app approves the item when it is in review again (a new
     * render, its check and vet, a new block), in place of opening an ask
     * (approveFixed); the approval names his words verbatim and the ask. A
     * later review voids
     * the arm (fixedApprovalProblem).
     */
    armFixedApproval(id, { askId, by }) {
      const who = String(by ?? "").trim() || "the director";
      return updateItem(
        id,
        ["draft", "finished"],
        (it) => {
          const last = it.reviews.at(-1);
          if (
            last?.action !== "revise" ||
            last.by !== "Nil" ||
            !last.askId ||
            last.askId !== askId
          ) {
            refuse(
              `${id}'s last review is not Nil's revise from ask ${askId}: ${last ? `it is ${last.action} by ${last.by}${last.askId ? ` from ask ${last.askId}` : " on the review page"}` : "it has none"}`,
            );
          }
          it.fixedApproval = {
            askId,
            words: last.notes,
            revisedVideoSha256: last.videoSha256,
            revisedAt: last.at,
            armedBy: who,
            armedAt: new Date().toISOString(),
          };
        },
        `approval of the fixed render armed by ${who} (Nil's revise, ask ${askId})`,
      );
    },

    /**
     * Approve an item from its armed revise (armFixedApproval), with every
     * check of an approval (store.review: in review, this video and block,
     * one video of a game, the file's bytes). By Nil, as his words grant
     * it; `fixed` records them and the ask. Opens no ask.
     */
    approveFixed(id) {
      const item = needItem(id);
      const problem = fixedApprovalProblem(item);
      if (problem) refuse(problem);
      const revise = item.reviews.at(-1);
      return api.review(id, {
        action: "approve",
        notes: "",
        videoSha256: item.render.video.sha256,
        copySha256: blockSha256(item.copy.block),
        by: "Nil",
        memberId: revise.memberId,
        askId: item.fixedApproval.askId,
        fixed: {
          askId: item.fixedApproval.askId,
          words: item.fixedApproval.words,
          revisedVideoSha256: item.fixedApproval.revisedVideoSha256,
          armedBy: item.fixedApproval.armedBy,
        },
      });
    },

    /**
     * Keep an approved item from posting, approval kept (Wall Game PM,
     * 2026-10-31: a render fault, a ghost walk through a wall, in 7
     * approved videos; Nil decides about the approvals). The hold binds the
     * approved video: a new render that Nil approves has other bytes, so it
     * is not held (isHeld). A withdraw and a new approval of the same video
     * keep it held.
     */
    hold(id, why, by) {
      const reason = String(why ?? "").trim();
      if (!reason) refuse("hold needs the reason");
      const who = String(by ?? "").trim() || "the director";
      return updateItem(
        id,
        ["approved"],
        (item) => {
          item.hold = {
            videoSha256: item.approval.videoSha256,
            why: reason.slice(0, 300),
            by: who,
            at: new Date().toISOString(),
          };
        },
        `held by ${who}: ${reason.slice(0, 300)}`,
      );
    },

    /**
     * Let one item post to a paused platform (routes.mjs PLATFORM_PAUSES):
     * X is off by default since 2026-12-17, and Wall Game Growth opts in an
     * item for the biggest bangers (Nil, ask eeac1bfb). Only before a slot
     * takes the item: the slot fixes its platforms. `on` false removes it.
     */
    unpause(id, platform, by, on = true) {
      if (!UNPAUSABLE.includes(platform)) {
        refuse(`only ${UNPAUSABLE.join(", ")} can be opted in past its pause`);
      }
      const who = String(by ?? "").trim();
      if (!who) refuse("name who opts the item in: --by");
      return updateItem(
        id,
        ["draft", "finished", "approved"],
        (item) => {
          if (on) {
            item.unpaused = {
              ...item.unpaused,
              [platform]: { by: who, at: new Date().toISOString() },
            };
            return;
          }
          if (!item.unpaused?.[platform])
            refuse(`${id} is not opted in to ${platform}`);
          delete item.unpaused[platform];
          if (!Object.keys(item.unpaused).length) delete item.unpaused;
        },
        `${platform} ${on ? "opted in" : "opt-in removed"} by ${who}`,
      );
    },

    /** Lift a hold by hand (a new approved video lifts it on its own). */
    release(id, by) {
      const who = String(by ?? "").trim() || "the director";
      return updateItem(
        id,
        ["approved"],
        (item) => {
          if (!isHeld(item)) refuse(`${id} is not held`);
          delete item.hold;
        },
        `hold released by ${who}`,
      );
    },

    /**
     * The director stops work on an item that Nil has not reviewed (a game
     * that does not make a video). It is discarded with the director's
     * reason as an event; Nil's discards are review actions instead. A
     * real-board item is approved from the start, so Growth drops it there.
     */
    drop(id, why) {
      const reason = String(why ?? "").trim();
      if (!reason) refuse("drop needs the reason");
      const realBoard = isRealBoard(needItem(id));
      return updateItem(
        id,
        realBoard ? ["approved"] : ["draft", "finished"],
        (item) => {
          if (realBoard) {
            item.state = "discarded";
            return;
          }
          expectStage(
            item,
            isSpecial(item) ? SPECIAL_SETTLED : SETTLED,
            "drop",
          );
          item.state = "discarded";
        },
        `dropped${realBoard ? "" : " by the director"}: ${reason.slice(0, 300)}`,
      );
    },
  };
  return api;
};

/** Version 1's day states that were a candidate's production states. */
const V1_PRODUCTION = [
  "picked",
  "directed",
  "rendering",
  "rendered",
  "render-failed",
  "checked",
];
/** Every field a version 1 day file may have, and of its approval. */
const V1_FIELDS = [
  "day",
  "state",
  "createdAt",
  "updatedAt",
  "candidate",
  "style",
  "styleVersion",
  "copy",
  "caption",
  "edl",
  "render",
  "check",
  "approval",
  "earlierAsks",
  "posts",
  "renders",
  "replaced",
  "events",
];
const V1_APPROVAL_FIELDS = [
  "askId",
  "askedAt",
  "modes",
  "videoSha256",
  "copy",
  "caption",
  "decision",
  "approver",
  "answeredAt",
  "reply",
  "replacesAskId",
  "sameVideoAs",
];

/**
 * A version 1 day file (one game, one render, one block) as version 2, with
 * that game as candidate A. Nothing is dropped: a field that version 1 never
 * had stops the migration, so an unknown field is seen, not lost.
 */
export const migrateV1 = (v1) => {
  const unknown = Object.keys(v1).filter((k) => !V1_FIELDS.includes(k));
  if (unknown.length) {
    throw new Error(
      `${v1.day}: version 1 has no field ${unknown.join(", ")}; the migration would lose it`,
    );
  }
  const offeredA = (a) => {
    const extra = Object.keys(a).filter((k) => !V1_APPROVAL_FIELDS.includes(k));
    if (extra.length) {
      throw new Error(
        `${v1.day}: version 1's approval has no field ${extra.join(", ")}; the migration would lose it`,
      );
    }
    const { videoSha256, copy, decision, ...rest } = a;
    return {
      ...rest,
      offered: {
        A: {
          videoSha256,
          copySha256: copy ? copySha256(copy) : null,
          copy: copy ?? null,
          gameId: v1.candidate?.gameId ?? null,
          edlSha256: v1.edl?.sha256 ?? null,
          caption: v1.edl?.doc?.caption ?? null,
        },
      },
      decision:
        decision === "approve" ? "pick" : decision === "reject" ? "none" : null,
      picked: decision === "approve" ? "A" : null,
      videoSha256: decision === "approve" ? videoSha256 : null,
      copy: decision === "approve" ? (copy ?? null) : null,
    };
  };
  const production = V1_PRODUCTION.includes(v1.state);
  return {
    version: 2,
    day: v1.day,
    state: production ? "open" : v1.state,
    createdAt: v1.createdAt,
    updatedAt: v1.updatedAt,
    cands: {
      A: {
        label: "A",
        // From the ask on, version 1's video had passed its check.
        state: production ? v1.state : "checked",
        pickedAt: v1.createdAt,
        candidate: v1.candidate,
        style: v1.style,
        styleVersion: v1.styleVersion,
        edl: v1.edl ?? null,
        render: v1.render ?? null,
        check: v1.check ?? null,
        copy: v1.copy ?? null,
        copyFor: v1.copy ? (v1.render?.video?.sha256 ?? null) : null,
        replaced: v1.replaced ?? [],
        // A cycle from before Growth's block had the director's caption.
        ...(v1.caption !== undefined && { caption: v1.caption }),
      },
    },
    approval: v1.approval ? offeredA(v1.approval) : null,
    earlierAsks: (v1.earlierAsks ?? []).map(offeredA),
    posts: v1.posts ?? {},
    renders: v1.renders ?? {},
    events: v1.events ?? [],
  };
};

/** A track played from the video's first ply (startPly) to its end. */
const oneCue = (track, startPly) => [{ fromPly: startPly, track }];

/**
 * A version 2 day file as version 3: a list's "music" and a render's music
 * become cue lists (edl.mjs). A version 2 string named the one track the
 * whole video played, so it becomes one cue from the video's first ply, and
 * a render's cue starts at second 0. The list's text is rewritten with it,
 * because a render sends the text to the 4090, and its sha256 follows the
 * text. What a render or an ask recorded (render.edlSha256, the offers'
 * edlSha256) stays: it is what the renderer read. Approvals and copy blocks
 * bind the video's sha256, which does not change.
 */
export const migrateV2 = (v2) => {
  const cand = (c) => {
    const music = c.edl?.doc?.music;
    if (typeof music !== "string" && typeof c.render?.music !== "string") {
      return c;
    }
    const startPly = c.edl?.doc?.startPly ?? 0;
    const edl =
      typeof music === "string"
        ? (() => {
            // As direct writes it (routes.mjs).
            const text =
              JSON.stringify(
                { ...JSON.parse(c.edl.text), music: oneCue(music, startPly) },
                null,
                2,
              ) + "\n";
            return {
              ...c.edl,
              doc: { ...c.edl.doc, music: oneCue(music, startPly) },
              text,
              sha256: createHash("sha256").update(text).digest("hex"),
            };
          })()
        : c.edl;
    const render =
      typeof c.render?.music === "string"
        ? {
            ...c.render,
            music: [{ fromPly: startPly, track: c.render.music, at: 0 }],
          }
        : c.render;
    return { ...c, edl, render };
  };
  return {
    ...v2,
    version: VERSION,
    cands: Object.fromEntries(
      Object.entries(v2.cands).map(([label, c]) => [label, cand(c)]),
    ),
  };
};

/** Every field a version 3 candidate may have. */
const CAND_FIELDS = [
  "label",
  "state",
  "pickedAt",
  "candidate",
  "style",
  "styleVersion",
  "edl",
  "render",
  "check",
  "copy",
  "copyFor",
  "replaced",
  "caption",
];

/**
 * One candidate of a version 3 day file as a video item (the review queue,
 * 2026-10-28). The day file stays as history; the item names it. Its state:
 * - the picked candidate of an approved day: approved, posted or
 *   post-failed as the day was, with the day's posts and the approval's
 *   video and block (no modes: an item posts where it is live at its slot);
 * - a candidate an answered ask offered and Nil did not pick: discarded,
 *   with that answer's words as its note;
 * - any other: finished when its check passed, else draft.
 * Nil's answers become review rows marked with their ask. A field that a
 * candidate never had stops the migration, so it is seen, not lost.
 */
export const itemFromDay = (record, label) => {
  const cand = record.cands[label];
  const unknown = Object.keys(cand).filter((k) => !CAND_FIELDS.includes(k));
  if (unknown.length) {
    throw new Error(
      `${record.day} ${label}: a candidate has no field ${unknown.join(", ")}; the migration would lose it`,
    );
  }
  const answered = [
    ...(record.earlierAsks ?? []),
    ...(record.approval ? [record.approval] : []),
  ].filter((a) => a.decision !== null);
  const review = (a, action) => ({
    action,
    notes: a.reply ?? "",
    by: a.approver,
    memberId: null,
    at: a.answeredAt,
    videoSha256: a.offered[label].videoSha256,
    copySha256: a.offered[label].copySha256,
    migratedFromAsk: a.askId,
  });
  const approval = record.approval;
  const approved =
    approval?.decision === "pick" && approval.picked === label
      ? approval
      : null;
  const passed = answered.filter((a) => a.offered[label] && a.picked !== label);
  const state = approved
    ? record.state === "posted" || record.state === "post-failed"
      ? record.state
      : "approved"
    : passed.length
      ? "discarded"
      : cand.state === "checked"
        ? "finished"
        : "draft";
  // The block: Growth's, or (before Growth) the one the approval bound.
  const copy = cand.copy
    ? {
        block: cand.copy,
        sha256: copySha256(cand.copy),
        forVideoSha256: cand.copyFor,
        storedAt: null,
      }
    : approved?.copy
      ? {
          block: approved.copy,
          sha256: approved.offered[label].copySha256,
          forVideoSha256: approved.videoSha256,
          storedAt: null,
        }
      : null;
  // An approval that still has to post must bind the block and the video
  // the item carries, or the poster would refuse it for ever (Video
  // Reviewer 2, 2026-10-28): a day like that stops the start-up.
  if (state === "approved" || state === "post-failed") {
    const a = approved.offered[label];
    if (
      copy?.sha256 !== a.copySha256 ||
      copy.forVideoSha256 !== a.videoSha256
    ) {
      throw new Error(
        `${record.day} candidate ${label}: the approval binds video ${String(a.videoSha256).slice(0, 12)} and block ${String(a.copySha256).slice(0, 12)}, but the candidate carries video ${String(copy?.forVideoSha256).slice(0, 12)} and block ${String(copy?.sha256).slice(0, 12)}`,
      );
    }
  }
  return {
    version: ITEM_VERSION,
    id: itemId(record.day, label),
    createdAt: cand.pickedAt ?? record.createdAt,
    updatedAt: record.updatedAt,
    gameId: cand.candidate?.gameId ?? null,
    source: {
      migratedFrom: {
        day: record.day,
        label,
        replaced: cand.replaced ?? [],
        ...(cand.caption !== undefined && { postCaption: cand.caption }),
      },
    },
    candidate: cand.candidate,
    style: cand.style ?? null,
    styleVersion: cand.styleVersion ?? null,
    edl: cand.edl ?? null,
    render: cand.render ?? null,
    check: cand.check ?? null,
    caption: cand.edl?.doc?.caption ?? null,
    payoff: cand.edl?.doc?.payoff ?? null,
    copy,
    state,
    reviews: approved
      ? [review(approved, "approve")]
      : passed.length
        ? [review(passed.at(-1), "discard")]
        : [],
    approval: approved && {
      videoSha256: approved.videoSha256,
      copySha256: approved.offered[label].copySha256,
      by: approved.approver,
      at: approved.answeredAt,
    },
    posts: approved ? (record.posts ?? {}) : {},
    events: [
      {
        utc: record.updatedAt,
        what: `migrated from day ${record.day}, candidate ${label} (${cand.state})`,
      },
    ],
  };
};

/** Read a JSONL log (posts, feedback); a missing file is an empty log. */
export const readPostLog = (path) => {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
};
