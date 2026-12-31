/**
 * The crew lead's commands for the daily videos. Each video is an item
 * (store.mjs): a game, an edit list, a render, a check and Growth's copy
 * block. A finished item with a fresh block goes to Nil's review on the
 * app's /review page; an approved item posts at the next slot. Each command
 * is a step in routes.mjs; the app keeps the record and refuses a step out
 * of order, so a session that starts cold can run `status` and go on.
 *
 *   node scripts/game-video/daily/crew.mjs <command> [options]
 *
 * Every production command names its item with --item <id> (v-<day>-<n>).
 * A flag the command does not take, or a stray word, stops it before it
 * does anything (COMMAND_FLAGS).
 *
 *   status [--item ID]             every item in work, by state, with the
 *                                  counts; with --item, that one item
 *                                  (whatever its state)
 *   feedback [--last N]            Nil's last N review actions (default 10),
 *                                  with his notes, verbatim. Read it before
 *                                  you direct
 *   facts --report F [--top N]     the candidates' facts, to write the on-video
 *                                  caption from
 *   pick --report F [--rank N | --game ID] [--style S]
 *                                  a new item: a game by rank in report F,
 *                                  or by id (--game) from any day's report.
 *                                  Prints its id. No post text: Wall Game
 *                                  Growth writes it (copy)
 *   pick --from ID [--style S]     a new item with the game of item ID, which
 *                                  Nil discarded: carry-over. A game posts
 *                                  once: pick refuses a game with an item
 *                                  approved, posting, posted or post-failed,
 *                                  and names one in work or in review
 *   special --from ID              a SPECIAL item: a one-off video made
 *                                  outside the renderer (e.g. a posted video
 *                                  on a billboard), tied to the game of item
 *                                  ID, which must be posted. It skips the
 *                                  one-post-of-a-game rule. Prints its id.
 *                                  Then, as any item: script, script-review
 *                                  (its script needs a section that starts
 *                                  with a line "VET CHECKS" or a markdown
 *                                  heading "## VET CHECKS": the checks
 *                                  vet-prompt gives the vet)
 *   special --item ID --video F --sources F --screen F
 *                                  the special item's video: the app copies
 *                                  the MP4 F into its videos and keeps it
 *                                  when the copy's sha256 is F's; --sources
 *                                  is a text file of where each part of the
 *                                  video comes from; --screen is the game
 *                                  video the special's screen plays (the
 *                                  file its build reads): the app hashes
 *                                  it and refuses a stored item's video,
 *                                  so the screen is a fresh render (C102).
 *                                  Refused until the
 *                                  item's latest script review passes. No
 *                                  edit list, lint, render or check: the
 *                                  item is finished, and its vet lets it
 *                                  into review
 *   real-board --video F --file F --copy-version V --nil-yes "<note>" --by NAME
 *                                  (Wall Game Growth) a finished video made
 *                                  with a camera, of a real board: --video is
 *                                  an upright h264 MP4, --file the copy block
 *                                  (as copy's), --nil-yes when and where Nil
 *                                  said yes to this video and text. No game,
 *                                  script, vet or review ask: the item is
 *                                  approved at once and posts at a slot in
 *                                  its turn, with no AI label. X only after
 *                                  x-on. To change it: drop, then again
 *   storyboard --item ID [--edl F] one image of every position of the item's
 *                                  game (scripts/game-video/storyboard.ts, on
 *                                  this box: no 4090, no view of the game).
 *                                  Open it before you write the edit list.
 *                                  With --edl, it checks the list against the
 *                                  game and marks each event on its ply.
 *   sounds                         the meme sounds by family, with Nil's
 *                                  preference: best, ok or disliked, which he
 *                                  sets by ear on the app's /daily/sounds
 *                                  page. Prefer best, then ok; `direct`
 *                                  allows a disliked one and names it. A
 *                                  sound with a high claim risk is listed
 *                                  last, and `direct` refuses it. Then the
 *                                  WINDOW: the sounds and pictures of the
 *                                  last 4 videos made, and which are out
 *   direct --item ID --edl F [--claim-risk-ok K,K] [--no-lint]
 *          [--what "<one line>"]
 *                                  the director's edit decision list for the
 *                                  item's game (scripts/game-video/edl.mjs);
 *                                  `status` names the default ending.
 *                                  It lints the list first and stores it
 *                                  only when nothing stops it (R1). A
 *                                  LIVE line (the capture is too old for
 *                                  the list) does not stop it: the list's
 *                                  render then captures the game live
 *                                  --claim-risk-ok accepts those sounds with
 *                                  a high claim risk on purpose (only when
 *                                  Nil asks for one). --no-lint stores
 *                                  without the lint, only when the 4090
 *                                  cannot lint. A finished item goes back to
 *                                  draft. After Nil's Revise, --what is
 *                                  needed: one line, e.g. "both of bro's
 *                                  pawns wave flags", that his next ask
 *                                  shows above the WHOLE video (Nil,
 *                                  2026-11-07: "full games only")
 *   lint --item ID [--edl F] [--claim-risk-ok K,K] [--capture [--force]]
 *                                  every fault of the item's list (or of F)
 *                                  at once, with ply and second: the app's
 *                                  checks and the renderer's, composed from
 *                                  the 4090's capture with no image (about
 *                                  2 s there, no view). STOP stops the list;
 *                                  WARN and NOTE are for you to read. Exits
 *                                  1 when something stops it. A game with
 *                                  no capture yet gets the app's checks,
 *                                  unless --capture: the capture-only job
 *                                  captures the game live on the 4090 (one
 *                                  view, counted as a live render's: a
 *                                  second one the same UTC day needs
 *                                  --force), saves the capture and lints
 *                                  from it. Nothing is shot, so nothing
 *                                  enters review; the first render then
 *                                  reads the capture (no view)
 *   render --item ID [--wait] [--force] [--live]
 *                                  a 4090 render of the item's list; --wait
 *                                  polls until it ends. When the 4090 has the
 *                                  game's capture the render reads it: no
 *                                  view. Otherwise (or with --live) it
 *                                  captures live, which adds one view to the
 *                                  real game, so a second live render of a
 *                                  game the same UTC day needs --force. Use
 *                                  --live when the renderer cannot use the
 *                                  capture (its line says so).
 *   preview --item ID --plies FROM..TO [--edl F]...
 *                                  a few seconds of the video: those plies of
 *                                  the item's edit list (or of F, a list for
 *                                  its game), rendered on the 4090 from the
 *                                  game's capture, so no view. It needs the
 *                                  game's first render (which saves the
 *                                  capture). Prints the MP4's path. A preview
 *                                  changes nothing in the item and can never
 *                                  be checked, reviewed or posted. For the
 *                                  PICTURE only: its music starts at its first
 *                                  frame. With several --edl (variants of
 *                                  the game's list), all are queued first,
 *                                  then each prints when it is done
 *   preview --item ID --draft [--plies FROM..TO] [--edl F]...
 *                                  a QUICK LOOK: the same video at 15 fps and
 *                                  540x960, not checked frame by frame, in
 *                                  about 15 s for a whole video on the
 *                                  4090. Without --plies, the whole list,
 *                                  its music where the video plays it. For
 *                                  timing and story; a clean quick look is
 *                                  not a clean render (its 15 fps can miss
 *                                  what the render stops)
 *   sheet --item ID                the contact sheet's path and its stills, in
 *                                  order: look at the PNG before `check`.
 *                                  Also the event strips (strips.mjs): each
 *                                  event's sounds against its move's
 *                                  landing, and a PNG of four frames per
 *                                  event (in /tmp/daily-strips)
 *   check --item ID --sheet SHA --verdicts F
 *                                  the director's verdict on each still, as
 *                                  [{"ply","kind","ok","note"}]: ok only when
 *                                  the still shows what the cue is for (a FAHHH
 *                                  or zoom shows the save wall). Every still
 *                                  ok (and every measure) finishes the item
 *   asks                           sync Nil's review asks now: each item
 *                                  in review gets one ask in his Inbox, and
 *                                  his answer is applied as on /review
 *                                  (review-asks.mjs). Run it when Nil
 *                                  answers one; the app also syncs each
 *                                  minute
 *   asks --again --item ID         a new ask for the item's video after
 *                                  its last ask closed with nothing
 *                                  applied (dismissed, unclear words, no
 *                                  notes). Nil reviews only in his Inbox
 *                                  (Nil, 2026-10-31)
 *   asks --apply --item ID --ask ASK --as approve|revise-reopen|revise-post|discard [--by NAME]
 *                                  Nil answered the item's last ask in his
 *                                  own words, so it closed unclear: the
 *                                  director reads them as one option, so he
 *                                  never answers twice (Wall Game Director,
 *                                  2026-12-16). The review is Nil's, his
 *                                  words verbatim, the ask and "read by"
 *                                  NAME (default Wall Game Director);
 *                                  revise-post arms the approval of the
 *                                  fixed render, as Revise and post does
 *   vet --item ID --video SHA --reviewer "<who>" --verdict pass|fail
 *       (--notes "<text>" | --notes-file F)
 *                                  the independent review of the item's
 *                                  FINAL video, after its check passed: a
 *                                  fresh reviewer that did not make it
 *                                  (Wall Game Director, 2026-10-28). SHA is
 *                                  the video the reviewer watched (the
 *                                  current one). `copy` refuses the item
 *                                  until the latest vet of its current
 *                                  video passes. Prints the record with the
 *                                  video's length and its effect and
 *                                  overlay counts. Sends no message.
 *                                  After a pass, deletes the reviewer's
 *                                  scratch folder (vet-prompt's) that holds
 *                                  F; after a fail it stays (scratch.mjs)
 *   script --item ID [--edl F] [--out F]
 *                                  phase 1 (SCRIPT.md): the draft of the
 *                                  item's script, from the list (F or the
 *                                  stored one), its lint (each ply's
 *                                  second) and the game's facts, in a new
 *                                  file (default /tmp/daily-scripts)
 *   script-review-prompt --item ID --script F [--edl F]
 *                                  SCRIPT-REVIEW.md and its inputs (the
 *                                  script, a storyboard, the facts, the
 *                                  list, the other videos of the batch, a
 *                                  NOTES file), ready to paste into a fresh
 *                                  reviewer
 *   script-review --item ID --script F --reviewer "<who>" --verdict pass|fail
 *       --notes-file F             record the script review. `render`
 *                                  refuses the item until the latest one
 *                                  since its pick or Nil's last revise
 *                                  passes
 *   script-fix --item ID --script F --by "<who>" --why "<lint line>"
 *                                  a text fix after the script passed (the
 *                                  lint forced a text, e.g. a caption's
 *                                  7th token): the whole fixed file goes on
 *                                  the passed review, so the stored script
 *                                  matches the video. Not for a story
 *                                  change: that needs a new review. The
 *                                  render vet reads the fixed text. On an
 *                                  approved item it changes no video and
 *                                  needs no new ask to Nil: it fixes the
 *                                  record only
 *   script-unchanged --item ID --by "<who>" --why "<reason>"
 *                                  Nil's revise asks only for a change of
 *                                  look (a sound, a mark, a place), not of
 *                                  the story: the script that passed
 *                                  before it carries over, with who decided
 *                                  it and why, and `render` needs no new
 *                                  script review. Only on a draft after a
 *                                  revise with no script review since. A
 *                                  story change still needs a review
 *   vet-prompt --item ID           VET-BRIEF.md and the item's inputs (video
 *                                  and sha256, sheet, strips, the stored
 *                                  list in a file, a storyboard, the
 *                                  players and colours, the game's facts,
 *                                  Nil's revise notes, the approved script
 *                                  and its review notes, a NOTES file and
 *                                  a scratch folder), ready to paste into a
 *                                  fresh reviewer
 *
 * THE DIRECTOR'S TOOLS read one video, V = --item ID (the item's current
 * video), --preview ID (a preview or quick look) or --video FILE, and write
 * only in /tmp/daily-tools. They change no item.
 *   scan V [--every S]             one PNG of a frame every S s (1.5) of the
 *                                  whole video: the narrative timing
 *   strip V --from T --seconds D [--fps F]
 *                                  one PNG of the frames of T..T+D at F a
 *                                  second (4): a beat, an overlay's life
 *   crop V --at T --box X,Y,W,H    one full-size crop of the frame at T s:
 *                                  does a mark touch a wall or a pawn?
 *   crop --item ID --at T --cell e7 [--radius N]
 *                                  the same around a cell and N cells (1)
 *                                  on each side, from the render's board
 *                                  grid; refused where the board is not at
 *                                  rest (a zoom, a freeze, a blunder, the
 *                                  ending, a cold open)
 *   audio V [--from T --seconds D] every silence, the loudness and true
 *                                  peak; with a range, the peak of each
 *                                  0.1 s too
 *   fullcheck V                    codec, size, fps and length, the first
 *                                  and last frames in one PNG, and the
 *                                  short-term loudness of each second
 *   loudness-ab V [--target L]     a copy at feed level (-14 LUFS) to
 *                                  compare by ear: never an item's video
 *   copy --item ID --file F --copy-version V
 *                                  (Wall Game Growth) the copy block for the
 *                                  item's video: one line per platform, each
 *                                  the exact text that posts (copy.mjs). V
 *                                  names Growth's copy style (e.g.
 *                                  growth-copy-1). The block is for the
 *                                  item's current video: a render that makes
 *                                  other bytes leaves it stale. A new block
 *                                  replaces the old until Nil approves;
 *                                  after that only a held copy (the post
 *                                  step passes the item over): the item is
 *                                  then in review again, and Nil gets a new ask
 *   hold --item ID --why "<reason>" [--by NAME]
 *                                  keep an approved item from posting, its
 *                                  approval kept (a render fault found after
 *                                  approval); a new approved render is not
 *                                  held. hold --item ID --release lifts it
 *   x-on --item ID --by "Wall Game Growth"
 *                                  (Growth only) X is paused by default
 *                                  (Nil, 2026-12-17): let this item post to
 *                                  X at its slot anyway, a biggest banger.
 *                                  The 48 h X gap and the copy check still
 *                                  hold. Before a slot takes the item
 *                                  (draft, finished or approved). x-off
 *                                  --item ID --by NAME removes it
 *   approve-fixed --item ID --ask ASK [--answer "<option>"] [--by NAME]
 *                                  Nil's revise on ASK said the fixed render
 *                                  needs no second look ("if you just fix
 *                                  those don't need to rerun it by me"):
 *                                  arm the approval. Refused unless the
 *                                  item's last review is his revise from
 *                                  ASK. When the item is in review again
 *                                  (new render, check, vet, new block) the
 *                                  app approves it by Nil, with his words
 *                                  and the ask, and opens no ask; now, if
 *                                  it is in review already.
 *                                  --answer: the item is APPROVED, and ASK
 *                                  is your own ask to Nil to fix it and
 *                                  post it with no second look. Give the
 *                                  option that he chose, word for word; the
 *                                  app reads his answer in the office. It
 *                                  is then his revise: a draft again, armed
 *   drop --item ID --why "<reason>"
 *                                  stop an item Nil has not reviewed (a game
 *                                  that does not make a video): discarded,
 *                                  with your reason
 *   queue --review-target N        (Growth or the director) how many items
 *                                  Growth wants in review (Growth,
 *                                  2026-10-28: 3, growing to 10); the
 *                                  review page and `status` show it
 *   post --item ID [--confirm-not-posted x,bluesky]
 *                                  (Growth) retry a post-failed item after
 *                                  the cause is fixed: only the platforms of
 *                                  its slot that did not post. A platform
 *                                  whose post may exist needs a check of the
 *                                  account, then --confirm-not-posted. For
 *                                  youtube the app checks: it reads the
 *                                  channel's last uploads and refuses when
 *                                  one has the item's title in any state,
 *                                  or when it cannot read them. Slots
 *                                  post approved items on their own; a retry
 *                                  uses no slot
 *   post --item ID --by-api <platform>
 *                                  (Growth) the fallback of a platform the
 *                                  slot left to a person (PLATFORMS_BY_HAND
 *                                  in review-post.mjs):
 *                                  the person could not post it, so it
 *                                  posts by the API now, also on a posted
 *                                  item. Only once: after it, the platform
 *                                  is in the item's set. Never after the
 *                                  hand post went up
 *   slot --now --by "<agent name>" (Growth) fire a slot now: the oldest
 *                                  approved item through the timer's own
 *                                  slot step (same checks, platforms, slot
 *                                  message and 6 h gap). Refused while a
 *                                  post runs, with no approved item, or
 *                                  within 6 h of the last post. --by is
 *                                  recorded in the slot message and the
 *                                  post log
 *   tiktok                         Nil's TikTok inbox: the draft that
 *                                  waits and since when, the last time he
 *                                  posted one, and the last status read
 *   tiktok --lost --by "<who>"     (Growth) the latest draft is lost: Nil
 *                                  says it is not in his inbox. The next
 *                                  slot sends one. Refused when no draft
 *                                  waits
 *   log [--dry-run]                the post log
 *   auth-check --platform x|instagram
 *                                  READ-ONLY: does the platform accept the
 *                                  app's credentials? X: the key pair alone
 *                                  (status only), yes/no facts on each
 *                                  key's shape, then GET /2/users/me with
 *                                  the connected account (handle, access
 *                                  level). Instagram: the account a post
 *                                  would go to. Posts nothing and prints
 *                                  no secret value
 *   ship --to <hash>               release a commit that is on main: run
 *                                  from the release checkout, it moves that
 *                                  checkout to <hash>, syncs and checks the
 *                                  4090 kit and restarts the app
 *                                  (daily/ship.mjs), stopping at the first
 *                                  failure. It never pushes or merges
 *
 * The app is found through the office's app registry (name game-video), or
 * given with --app http://127.0.0.1:<port>. The briefs and DIRECTOR.md are
 * read from the director's docs repo (~/nil/wallgame-director) as its main
 * has them committed, or from --docs DIR.
 */
import { isMain } from "../is-main.mjs";
import { gitEnv } from "../git-env.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAPTION_STYLE_VERSION,
  candidateFromReport,
  broLine,
  resultLine,
} from "./candidate.mjs";
import { validateEdl } from "../edl.mjs";
import { TAKEN_VOICES } from "../narration.mjs";
import { makeSpeech, PHONON_DIR, TTS_PYTHON } from "../narration/narrate.mjs";
import { WAITS } from "./desktop-budget.mjs";
import { ship } from "./ship.mjs";
import { stripPlan, writeStrips } from "./strips.mjs";
import { copyLines } from "./copy.mjs";
import { quoteLines } from "./quote.mjs";
import { dropVetScratch, scratchDir } from "./scratch.mjs";
import { noStoryLine } from "./post-instagram.mjs";
import { lintReport, lintStops } from "./lint.mjs";
import { errorText } from "./transport.mjs";
import { flagFaults, parseFlagLine } from "./flags.mjs";
import * as tools from "./tools.mjs";
import {
  currentScriptReview,
  isHeld,
  isRealBoard,
  isSpecial,
  renderScriptReview,
  scriptAfterRender,
  scriptText,
} from "./store.mjs";
import {
  batchLines,
  directorLines,
  scriptChecklist,
  scriptDraft,
  seatColors,
  specialVetPrompt,
  vetChecks,
} from "./script.mjs";
import { timelineOf } from "./strips.mjs";
import { windowLines } from "./sounds.mjs";
import { heldWords } from "./review-asks.mjs";
import { pickMarksLine, pickMarksOf } from "./pick-marks.mjs";

const OFFICE = "http://localhost:4000";
const HERE = dirname(fileURLToPath(import.meta.url));
const STORYBOARD = resolve(HERE, "../storyboard.ts");
/** By full path, as nightly-candidates.sh: a unit's PATH has no bun. */
const BUN = join(homedir(), ".bun/bin/bun");
/**
 * The director's docs repo (~/nil/wallgame-director, local only, branch
 * main), with the same paths as this repo had them. The briefs crew.mjs
 * prints (SCRIPT.md's checklist, SCRIPT-REVIEW.md, VET-BRIEF.md) and
 * DIRECTOR.md are read from it: a docs edit is live at once, where the
 * release copy this runs from lags main until a ship (Wall Game PM,
 * 2026-10-29). They are read as its main has them committed (git show),
 * never from its working tree, where another agent's edit may be half done
 * (Video Reviewer 1, review 75).
 */
const DOCS_REPO = join(homedir(), "nil/wallgame-director");
const DAILY_DIR = "scripts/game-video/daily";
/** Where the briefs are for a reader: the docs repo's daily folder, or --docs DIR. */
const docsDir = () => flag("docs") ?? join(DOCS_REPO, DAILY_DIR);
/**
 * A brief, its leading comment left out: from --docs DIR (the tests' own
 * copy), else as the docs repo's main has it committed.
 */
const brief = (name) => {
  const docs = flag("docs");
  let text;
  if (docs) {
    if (!existsSync(join(docs, name))) {
      die(`briefs not found at ${docs}: ${name} is missing; give --docs DIR`);
    }
    text = readFileSync(join(docs, name), "utf8");
  } else {
    const show = spawnSync(
      "git",
      ["-C", DOCS_REPO, "show", `main:${DAILY_DIR}/${name}`],
      // DOCS_REPO, never a hook's GIT_DIR (task 8d8bf577).
      { encoding: "utf8", env: gitEnv() },
    );
    if (show.status !== 0) {
      die(
        `briefs not found at ${DOCS_REPO} (main:${DAILY_DIR}/${name}): give --docs DIR`,
      );
    }
    text = show.stdout;
  }
  return text.replace(/^<!--[\s\S]*?-->\n+/, "").trimEnd();
};
/**
 * DIRECTOR.md's path for a reader, once DIRECTOR.md names the caption
 * style this code stamps on each pick (CAPTION_STYLE_VERSION): a script
 * written to other rules would not match its posts. The docs live outside
 * this repo, so the check runs here, not in a test.
 */
const rules = () => {
  const line = `Style version: \`${CAPTION_STYLE_VERSION}\` (\`CAPTION_STYLE_VERSION\`)`;
  if (!brief("DIRECTOR.md").includes(line)) {
    die(
      `DIRECTOR.md does not name the caption style ${CAPTION_STYLE_VERSION}: its line "${line}" is missing. Update DIRECTOR.md's "On-video caption" section, or CAPTION_STYLE_VERSION in candidate.mjs`,
    );
  }
  return join(docsDir(), "DIRECTOR.md");
};
/** About 40 times the 3 s of a 27-ply storyboard (2026-10-26). */
const STORYBOARD_TIMEOUT_MS = 120_000;
const APP_NAME = "game-video";

/**
 * The flags each command takes (flags.mjs: a plain name takes a value, "!"
 * is a switch, "*" may repeat). Every command also takes GLOBAL_FLAGS.
 * crew.mjs refuses any other flag before the command runs (task 8a9ea73f),
 * and a command that reads a flag its line does not name stops as a bug,
 * so this table cannot fall behind the code without a loud error.
 */
export const COMMAND_FLAGS = {
  status: "item",
  sounds: "",
  facts: "report top",
  pick: "report rank game style from caption! title!",
  vet: "item video reviewer verdict notes notes-file",
  asks: "again! item apply! ask as by",
  copy: "item file copy-version",
  render: "item wait! force! live!",
  preview: "item plies edl* draft!",
  direct: "item edl claim-risk-ok no-lint! what",
  lint: "item edl claim-risk-ok capture! force!",
  queue: "review-target",
  post: "item confirm-not-posted by-api",
  tiktok: "by lost!",
  slot: "by now!",
  hold: "item why by release!",
  "x-on": "item by",
  "x-off": "item by",
  "approve-fixed": "item ask by answer",
  drop: "item why",
  storyboard: "item edl",
  ship: "to",
  sheet: "item",
  check: "item sheet verdicts",
  feedback: "last",
  log: "dry-run!",
  "auth-check": "platform",
  scan: "item preview video every",
  strip: "item preview video from seconds fps",
  crop: "item preview video at box cell radius",
  audio: "item preview video from seconds",
  fullcheck: "item preview video",
  "loudness-ab": "item preview video target",
  script: "item edl out",
  "script-review-prompt": "item script edl",
  "script-review": "item script notes-file reviewer verdict",
  "script-unchanged": "item by why",
  "script-fix": "item script by why",
  "vet-prompt": "item",
  special: "from item video sources screen",
  "real-board": "video file copy-version nil-yes by",
};
/** The app's address and the director docs: for tests and other boxes. */
export const GLOBAL_FLAGS = "app docs";

const argv = process.argv.slice(2);
const command = argv[0];
const commandFlags = parseFlagLine(
  `${COMMAND_FLAGS[command] ?? ""} ${GLOBAL_FLAGS}`,
);
/** Stop on a read of a flag the command's line does not name: a bug. */
const declared = (name) => {
  if (!commandFlags.has(name)) {
    throw new Error(
      `crew.mjs bug: ${command} reads --${name}, which COMMAND_FLAGS.${command} does not name`,
    );
  }
};
const flag = (name) => {
  declared(name);
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
};
const has = (name) => {
  declared(name);
  return argv.includes(`--${name}`);
};
/** Every value of a flag that may repeat, in order. */
const flagsAll = (name) => {
  declared(name);
  return argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
};

const die = (message) => {
  console.error(message);
  process.exit(1);
};

const office = async (method, path, { body, type } = {}) => {
  const token = process.env.ISOMUX_AGENT_TOKEN;
  if (!token) die("ISOMUX_AGENT_TOKEN is not set; run this as an Isomux agent");
  const res = await fetch(`${OFFICE}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(type && { "content-type": type }),
    },
    body,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

const appBase = async () => {
  if (flag("app")) return flag("app");
  const { status, body } = await office("GET", `/api/apps/${APP_NAME}`);
  if (status !== 200) die(`cannot find the ${APP_NAME} app (HTTP ${status})`);
  return `http://127.0.0.1:${body.port}`;
};

const appTry = async (method, path, body) => {
  const res = await fetch(`${await appBase()}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { ok: res.ok, status: res.status, json: await res.json() };
};

const app = async (method, path, body) => {
  const { ok, status, json } = await appTry(method, path, body);
  if (!ok) die(`${method} ${path}: ${json.error ?? status}`);
  return json;
};

/**
 * The waits of a wait loop between its reads of the app: 50 ms, then half as
 * long again each time, up to 1 s after 8 reads (2.5 s). A job that ends at
 * once is seen at once (a preview's first read came only after 1 s, board
 * task 99d71521), and a job that stays queued for hours costs the app one
 * read a second.
 */
const FIRST_WAIT_MS = 50;
const LONGEST_WAIT_MS = 1000;
const waits = () => {
  let ms = FIRST_WAIT_MS;
  return async () => {
    await new Promise((r) => setTimeout(r, ms));
    ms = Math.min(ms * 1.5, LONGEST_WAIT_MS);
  };
};

/**
 * A GET of a wait loop (a lint, a render, a preview). The job runs in the
 * app, so a dropped connection is not the job's fault: a long capture lint
 * died on "fetch failed" (ECONNRESET) while the app went on and finished it
 * (4Q5C, 2026-12-19). Read again, 2 s apart, up to 5 faults in a row.
 */
const appRead = async (path) => {
  for (let fault = 1; ; fault += 1) {
    try {
      return await app("GET", path);
    } catch (err) {
      if (fault === 5) throw err;
      console.error(`GET ${path}: ${errorText(err)}; reading again`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
};

/**
 * Lint `edl` (or the item's stored list when it is undefined): queue it in
 * the app, wait, print the report and give the record. A list the app
 * refuses outright (not a list, another game) dies with why.
 */
const lintOf = async (item, edl, claimRiskOk, live = {}) => {
  const rec = await lintRecord(
    item,
    edl,
    claimRiskOk,
    (line) => console.log(line),
    live,
  );
  if (rec.state === "failed") {
    die(
      `lint ${rec.lintId} failed: ${rec.error}; if the 4090 is down, direct --no-lint stores without it`,
    );
  }
  console.log([...lintReport(rec), ...timingLines(rec.timings)].join("\n"));
  return rec;
};

/**
 * The narration's speech of `edl` (or of item `item`'s stored list), made
 * here before the app's job asks for it. The app's service runs with 512 MB
 * and one CPU, where the TTS model swaps until its 300 s time-out (6rF9 and
 * lab1821, 2026-12-20/21: 12 s by hand, ETIMEDOUT in the app); crew runs in
 * the agent's shell, with no such cap. The files go to the shared speech
 * cache (narrate.mjs), so the job finds them made. A box without the
 * voice's files, or another app (--app: a test's), skips this; a failure
 * here only warns, and the job tries again.
 * @param {string} item
 * @param {{ narration?: { text: string, speed?: number }[], narrator?: string } | null | undefined} edl
 */
const speakFirst = async (item, edl) => {
  if (flag("app")) return;
  const list =
    edl ??
    (await appRead(`/api/daily/item?id=${encodeURIComponent(item)}`)).edl?.doc;
  if (!list?.narration) return;
  // Takes are there already or no one makes them: the job says which.
  if (Object.hasOwn(TAKEN_VOICES, list.narrator ?? "")) return;
  if (!existsSync(list.narrator === undefined ? TTS_PYTHON : PHONON_DIR)) {
    return;
  }
  try {
    await makeSpeech(list);
  } catch (err) {
    console.error(
      `the narration's speech: ${err.message ?? err}; the job makes it in the app instead`,
    );
  }
};

/**
 * Queue a lint of `edl` (or the item's stored list) and wait for its end:
 * the record, done or failed. `say` gets each wait reason once. A list the
 * app refuses outright dies with why. `capture` (and `force`) ask for the
 * capture-only job when the 4090 has no capture of the game: one view.
 */
const lintRecord = async (
  item,
  edl,
  claimRiskOk,
  say,
  { capture = false, force = false } = {},
) => {
  await speakFirst(item, edl);
  const posted = await appTry("POST", "/api/daily/lint", {
    item,
    ...(edl !== undefined && { edl }),
    claimRiskOk,
    ...(capture && { capture: true }),
    ...(force && { force: true }),
  });
  if (!posted.ok) {
    die(
      `POST /api/daily/lint: ${posted.json.error ?? posted.status}; if the 4090 is down, direct --no-lint stores without it`,
    );
  }
  const { lintId } = posted.json;
  let said = null;
  const wait = waits();
  for (;;) {
    const rec = await appRead(
      `/api/daily/lint?id=${encodeURIComponent(lintId)}`,
    );
    if (rec.state === "failed" || rec.state === "done") return rec;
    if (rec.progress?.startsWith(WAITS) && rec.progress !== said) {
      say(`lint ${lintId}: ${rec.progress}`);
      said = rec.progress;
    }
    await wait();
  }
};

/** The item a production command works on: --item <id>. */
const itemFlag = () =>
  flag("item") ??
  die("name the item: --item <id> (crew.mjs status lists them)");

/** One item, whatever its state. */
const itemNamed = (id) =>
  app("GET", `/api/daily/item?id=${encodeURIComponent(id)}`);

/** The last videos made, without the item `id` if given (recentVideos). */
const recentWindow = (id) =>
  app("GET", `/api/daily/window${id ? `?item=${encodeURIComponent(id)}` : ""}`);

/**
 * The day's candidate report. The timer writes <day>.json, or <day>.skip with
 * the reason it found no candidates (nightly-candidates.sh).
 */
const readReport = (path) => {
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8"));
  const reportDay = basename(path).replace(/\.json$/, "");
  const skip = path.replace(/\.json$/, ".skip");
  if (skip !== path && existsSync(skip)) {
    die(`no candidates for ${reportDay}: ${readFileSync(skip, "utf8").trim()}`);
  }
  die(
    `no candidates for ${reportDay}: neither ${path} nor a .skip file exists`,
  );
};

/** The app's measures of a render (quality.mjs), one line each. */
const measureLines = (quality) =>
  Object.entries(quality ?? {}).map(
    ([name, m]) =>
      `  measure ${name}: ${m.ok ? (m.warn ? "WARN" : "ok") : "FAILED"} - ${m.note}`,
  );

/**
 * A warning when the video posts no Instagram Story (Wall Game Director,
 * 2026-10-29): the line Nil sees next to Approve. Not a measure: it does
 * not fail the check, and the video posts everywhere else.
 */
export const storyWarning = (video) => {
  const line = video && noStoryLine(video);
  return line ? [`  WARNING ${line}`] : [];
};

/**
 * How long a render or preview took, by step (render-4090.mjs timings), in
 * one line; none for a render from before the timings.
 */
export const timingLines = (t) => {
  if (!t) return [];
  const steps = ["check", "send", "start", "render", "fetch", "cleanup"]
    .filter((k) => typeof t[k] === "number")
    .map((k) => `${k} ${t[k]}`)
    .join(", ");
  const renderer = t.renderer
    ? `; renderer: ${Object.entries(t.renderer)
        .map(([k, v]) => `${k} ${v}`)
        .join(", ")}`
    : "";
  return [
    `  times (s): ${[steps, `total ${t.total}`].filter(Boolean).join("; ")}, ${t.workers} worker${t.workers === 1 ? "" : "s"}${renderer}`,
  ];
};

/**
 * The line of a held item (store.hold): how long it has been held, so it
 * is re-rendered or discarded, not held for ever (VR1 review 117 N1), or
 * null when it is not held.
 * @param {any} item
 * @param {number} [now] ms since the epoch
 */
export const holdLine = (item, now = Date.now()) => {
  if (!isHeld(item)) return null;
  const hours = (now - Date.parse(item.hold.at)) / 3_600_000;
  const age =
    hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours.toFixed(1)} h`;
  return `HELD ${age} (since ${item.hold.at.slice(0, 16).replace("T", " ")} UTC, by ${item.hold.by}): ${item.hold.why.replace(/[.\s]+$/, "")}. It does not post: re-render it, release it or discard it.`;
};

/** One item, in lines: its game, list, render, check, block and reviews. */
const itemLines = (k, progress = null) => {
  const g = k.candidate;
  const lines = [
    "",
    `ITEM ${k.id}: ${k.state}${k.reviewState ? ` (${k.reviewState})` : ""}, ${k.stage ?? ""}`,
    ...(isHeld(k) ? [holdLine(k)] : []),
    ...Object.entries(k.unpaused ?? {}).map(
      ([p, o]) =>
        `OPTED IN to ${p} past its pause by ${o.by} (${o.at.slice(0, 16).replace("T", " ")} UTC)`,
    ),
    ...(g
      ? [
          `game ${g.gameId}: ${seatsLine(g)}, ${g.movesCount} plies`,
          ...broLine(g, k.edl?.doc),
          resultLine(g),
          ...g.facts,
        ]
      : []),
    ...k.reviews.flatMap((r) => [
      `Nil ${r.action} at ${r.at}${r.notes ? ", notes verbatim:" : ""}`,
      ...(r.notes ? quoteLines(r.notes, "  ") : []),
    ]),
  ];
  if (isRealBoard(k)) {
    lines.push(
      `real-board item: a camera video, ${k.render.video.path} (${k.render.video.bytes} bytes, sha256 ${k.render.video.sha256.slice(0, 12)}, ${k.render.video.durationSeconds} s); no game, script, render or vet`,
      ...(k.approval
        ? [`approved by ${k.approval.by}: ${k.approval.nilYes}`]
        : []),
      ...storyWarning(k.render.video),
    );
  } else if (isSpecial(k)) {
    lines.push(
      `special item: a video made outside the renderer, of the posted ${k.source.specialFrom}; no edit list, render or check`,
      k.render
        ? `video ${k.render.video.path} (${k.render.video.bytes} bytes, sha256 ${k.render.video.sha256.slice(0, 12)}, ${k.render.video.durationSeconds} s), attached at ${k.render.finishedAt}; sources ${k.render.sources.file} (sha256 ${k.render.sources.sha256.slice(0, 12)})`
        : `no video yet: crew.mjs special --item ${k.id} --video <mp4> --sources <file> --screen <mp4>, after its script review passes`,
      ...(k.render ? storyWarning(k.render.video) : []),
    );
  } else if (k.edl) {
    lines.push(
      `edit list ${k.edl.sha256.slice(0, 12)}:`,
      ...k.edl.summary.map((l) => `  ${l}`),
    );
  } else {
    lines.push("no edit list yet");
  }
  if (k.render && !isSpecial(k) && !isRealBoard(k)) {
    lines.push(
      k.render.error
        ? `render ${k.render.jobId}: FAILED ${k.render.error}`
        : k.render.video
          ? `render ${k.render.jobId}: ${k.render.video.path} (${k.render.video.bytes} bytes, sha256 ${k.render.video.sha256.slice(0, 12)}), sheet ${k.render.sheet.path}`
          : `render ${k.render.jobId}: running - ${progress ?? "queued"}`,
      ...measureLines(k.render.quality),
      ...storyWarning(k.render.video),
      ...timingLines(k.render.timings),
    );
  }
  if (k.check) {
    lines.push(
      `contact sheet check: ${k.check.ok ? "all ok" : "FAILED"}`,
      ...k.check.verdicts.map(
        (v) => `  ply ${v.ply} ${v.kind}: ${v.ok ? "ok" : "BAD"} - ${v.note}`,
      ),
    );
  }
  if (k.vet !== undefined && k.render?.video && !isRealBoard(k)) {
    lines.push(
      k.vet
        ? `independent review: ${k.vet.verdict.toUpperCase()} by ${k.vet.reviewer} at ${k.vet.at} (video ${k.vet.videoSha256.slice(0, 12)})${k.vet.verdict === "pass" ? "" : " (copy refuses)"}`
        : `independent review: none for this video (copy refuses)`,
    );
  }
  lines.push(
    ...(k.copy
      ? [
          `copy block (${k.copy.block.version})${k.staleCopy ? `: STALE - ${k.staleCopy}` : ""}:`,
          ...copyLines(k.copy.block).map((l) => `  ${l}`),
        ]
      : ["no copy block from Wall Game Growth yet"]),
  );
  // The app gives these for an item in review; one that is over has none.
  lines.push(...(k.reviewNotes ?? []).map((l) => `  in review: ${l}`));
  for (const [p, r] of Object.entries(k.posts)) {
    lines.push(
      `${p}: ${r.ok ? `${r.mode} ${r.postId} ${r.url}` : `FAILED ${r.error ?? "pending"}`}`,
    );
  }
  return lines;
};

const summary = (s) => {
  const c = s.counts;
  return [
    `modes ${Object.entries(s.modes)
      .map(([p, m]) => `${p}=${m}`)
      .join(" ")}`,
    // Why each dry-run platform is not live (a missing key, a pause).
    ...Object.entries(s.modeReasons ?? {}).map(
      ([p, why]) => `  ${p} dry-run: ${why.join("; ")}`,
    ),
    `items: draft ${c.draft}, revise ${c.revise}, in review ${c.inReview} (target ${s.reviewTarget}), waiting for copy ${c.waitingCopy}, approved ${c.approved}${c.held ? ` (held ${c.held}: they do not post)` : ""}, posting ${c.posting}, post failed ${c.postFailed}, posted ${c.posted}, discarded ${c.discarded}`,
    ...s.items.filter(isHeld).map((k) => `${k.id}: ${holdLine(k)}`),
    `default ending ${s.suggestedEnding}${s.suggestedEnding === "ko" ? " (it takes no ending bar: with a bar, use gg or replay)" : ""}; last posted music ${s.lastMusic?.length ? s.lastMusic.join(", ") : "none"}`,
    ...s.items.flatMap((k) => itemLines(k, k.renderProgress)),
  ].join("\n");
};

const state = () => app("GET", "/api/daily/state");

/** The state's line for one item: the items in work carry what is derived. */
const itemSummary = async (id) => {
  const s = await state();
  const k = s.items.find((x) => x.id === id) ?? (await itemNamed(id));
  const ask = (await app("GET", "/api/daily/asks"))[k.id];
  return [
    ...itemLines(k, k.renderProgress),
    ...(ask ? [`review ask: ${askRecordLine(ask)}`] : []),
  ].join("\n");
};

/**
 * An item's latest vet, with what its notes can be checked against: the
 * video's length and how many of each effect kind and overlay asset the
 * edit list has (Wall Game Director, 2026-10-28).
 */
export const vetLines = (item) => {
  const v = item.vets.at(-1);
  const count = (keys) =>
    Object.entries(keys.reduce((n, k) => ({ ...n, [k]: (n[k] ?? 0) + 1 }), {}))
      .map(([k, n]) => `${k} ${n}`)
      .join(", ") || "none";
  // A special item has no list: no effects or overlays to count.
  const events = isSpecial(item) ? null : item.edl.doc.events;
  return [
    `${item.id}: vet ${v.verdict.toUpperCase()} by ${v.reviewer} at ${v.at}, video ${v.videoSha256.slice(0, 12)}`,
    `  video length: ${item.render.video.durationSeconds ?? "?"} s`,
    ...(events
      ? [
          `  effects: ${count(events.filter((e) => e.kind !== "overlay").map((e) => e.kind))}`,
          `  overlays: ${count(events.filter((e) => e.kind === "overlay").map((e) => e.asset))}`,
        ]
      : []),
    "  notes:",
    ...quoteLines(v.notes, "  "),
  ];
};

/**
 * One row of Nil's feedback, in lines: a review action, or (before the
 * review queue) his answer to a daily ask.
 */
export const feedbackLines = (r) =>
  r.itemId
    ? [
        `${r.itemId} (game ${r.gameId}): ${r.action} by ${r.by} at ${r.utc}, video ${String(r.videoSha256).slice(0, 12)}, edit list ${String(r.edlSha256).slice(0, 12)}`,
        ...(r.notes
          ? ["  notes, verbatim:", ...quoteLines(r.notes, "  ")]
          : ["  notes: (none)"]),
      ]
    : [
        `${r.day} ask ${r.askId}: ${r.picked ? `${r.picked} picked` : "none picked"} by ${r.approver} at ${r.utc}`,
        ...(r.recommended
          ? [`  you recommended ${r.recommended.label}: ${r.recommended.why}`]
          : []),
        ...r.offered.map(
          (o) =>
            `  ${o.label}: game ${o.gameId}, edit list ${String(o.edlSha256).slice(0, 12)}, video ${String(o.videoSha256).slice(0, 12)}, caption ${JSON.stringify(o.caption)}`,
        ),
        ...(r.reply === null
          ? ["  reply: (none)"]
          : ["  reply, verbatim:", ...quoteLines(r.reply, "  ")]),
      ];

/**
 * The seats as the video shows them, with each seat's colour. The
 * renderer's rule (dailySeatColors): an AI is red; two humans are red for
 * seat 1 and blue for seat 2, and so are two bots.
 */
const seatsLine = (c) => {
  const colors = seatColors(c);
  return c.seats
    .map(
      (s) =>
        `${s.name} (${s.kind}, ${colors[s.playerOrder] === "red" ? "Red" : "Blue"})`,
    )
    .join(" vs ");
};

/** The storyboard PNG of item `c` (marked by the list at `edl`, if any). */
const storyboardOf = (c, edl) => {
  // A new folder per run: nothing that exists is written over.
  const dir = scratchDir("wallgame-storyboard", c.id);
  const candidate = join(dir, "candidate.json");
  writeFileSync(candidate, JSON.stringify(c.candidate));
  const run = spawnSync(
    BUN,
    [
      STORYBOARD,
      "--candidate",
      candidate,
      "--out",
      join(dir, `${c.candidate.gameId}.png`),
      ...(edl ? ["--edl", edl] : []),
    ],
    {
      encoding: "utf8",
      timeout: STORYBOARD_TIMEOUT_MS,
      // SIGTERM: playwright then closes the Chrome it started.
      killSignal: "SIGTERM",
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  const line = run.stdout
    ?.split("\n")
    .reverse()
    .find((l) => l.startsWith("RESULT "));
  if (run.status !== 0 || !line) {
    die(
      `the storyboard failed (exit ${run.status}${run.signal ? `, ${run.signal}` : ""}): ${(run.error?.message ?? run.stderr ?? "").trim().split("\n").slice(-10).join("\n") || "no RESULT line"}`,
    );
  }
  return JSON.parse(line.slice("RESULT ".length));
};

/**
 * The event strips of item `c`'s render (strips.mjs): its lines, and the
 * PNG, made once per render. null when the render has no timeline.
 */
const stripsOf = async (c) => {
  const timeline = c.render.timeline;
  if (!timeline) return null;
  const plan = stripPlan(timeline, c.render.video.durationSeconds ?? 0);
  const out = join(tmpdir(), "daily-strips", `${c.render.jobId}.png`);
  if (!existsSync(out)) {
    mkdirSync(dirname(out), { recursive: true });
    await writeStrips({ mp4: c.render.video.path, plan, out });
  }
  return { lines: plan.flatMap((row) => row.lines), path: out };
};

/**
 * The video a tool reads: the item's current video (--item), a preview or
 * quick look (--preview), or a file (--video). Its path, and a name for
 * the tool's folder.
 */
const toolVideo = async () => {
  const given = ["item", "preview", "video"].filter((f) => flag(f));
  if (given.length !== 1) {
    die("name one video: --item ID, --preview ID or --video FILE");
  }
  if (flag("item")) return itemVideo(await itemNamed(flag("item")));
  if (flag("preview")) {
    const id = flag("preview");
    const p = await app(
      "GET",
      `/api/daily/preview?id=${encodeURIComponent(id)}`,
    );
    if (p.state !== "done") die(`preview ${id} is ${p.state}, not done`);
    return { video: p.video.path, name: id };
  }
  const path = resolve(flag("video"));
  if (!existsSync(path)) die(`no file ${path}`);
  return { video: path, name: basename(path).replace(/\.[^.]*$/, "") };
};

/** A number flag, or `fallback` when it is not given. */
const numberFlag = (name, fallback) => {
  const text = flag(name);
  if (text === undefined) return fallback;
  const n = Number(text);
  if (!Number.isFinite(n)) die(`--${name} is a number, got ${text}`);
  return n;
};

/** Run one tool; its lines, or its fault as one line and exit 1. */
/** An item's current video, for a tool. */
const itemVideo = (c) => {
  const path =
    c.render?.video?.path ?? die(`${c.id} has no video yet: render it`);
  if (!existsSync(path)) die(`${c.id}'s video ${path} is not there`);
  return { video: path, name: c.id };
};

/** A tool on the video the flags name, or on `source` ({video, name}). */
const runTool = async (fn, options, source) => {
  try {
    console.log(
      fn({ ...(source ?? (await toolVideo())), ...options }).join("\n"),
    );
  } catch (err) {
    die(`${command}: ${err.message}`);
  }
};

/**
 * What one ask sync did, and each item's last ask (review-asks.mjs).
 * @param {{ opened: string[], applied: string[], withdrawn: string[],
 *   told: string[], held: string[], asks: Record<string, any> }} did
 */
export const askLines = (did) => [
  `asks: opened ${did.opened.join(", ") || "-"}; applied ${did.applied.join(", ") || "-"}; withdrawn ${did.withdrawn.join(", ") || "-"}; held ${did.held.join(", ") || "-"}; director told about ${did.told.join(", ") || "-"}`,
  ...Object.entries(did.asks)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, r]) => `  ${id}: ${askRecordLine(r)}`),
];

/** An item's ask record in one line (review-asks.mjs), for asks and status. */
export const askRecordLine = (r) =>
  r.status === "held"
    ? `no ask yet: ${heldWords(r.batchAt)}, video ${String(r.videoSha256).slice(0, 12)}`
    : `ask ${r.askId ?? "-"} ${r.status}${r.note ? ` (${r.note})` : ""}, video ${String(r.videoSha256).slice(0, 12)}`;

const commands = {
  async status() {
    if (flag("item")) return console.log(await itemSummary(flag("item")));
    console.log(summary(await state()));
  },

  /**
   * Each family's moment and sounds: best, then ok, then disliked, then the
   * ones with a high claim risk (with their level). A source note (a claim
   * risk, a weaker source) follows its key in brackets.
   */
  async sounds() {
    const sounds = await app("GET", "/api/daily/sounds");
    for (const family of new Set(sounds.map((x) => x.family))) {
      const members = sounds.filter((x) => x.family === family);
      const names = (choice) =>
        members
          .filter((x) => x.choice === choice && !x.claimRisk && !x.retired)
          .map((x) => (x.note ? `${x.key} [${x.note}]` : x.key))
          .join(", ") || "-";
      const risky = members
        .filter((x) => x.claimRisk)
        .map((x) => `${x.key} (${x.choice}) [${x.note}]`);
      const out = members.filter((x) => x.retired).map((x) => x.key);
      console.log(
        `${family} (${members[0].moment ?? "no moment"}): best ${names("best")}; ok ${names("ok")}; disliked ${names("disliked")}${risky.length ? `; claim risk, refused: ${risky.join(", ")}` : ""}${out.length ? `; retired by Nil, refused: ${out.join(", ")}` : ""}`,
      );
    }
    for (const x of sounds.filter((s) => s.defaultFor)) {
      console.log(
        `${x.key} is the default on ${x.defaultFor}; name another with vsSound or finishSound in the list`,
      );
    }
    console.log("\nWINDOW (the last videos made: sounds; finish / pictures):");
    for (const l of windowLines(await recentWindow())) {
      console.log(`  ${l}`);
    }
  },

  /** The top candidates in plain words. Nothing here is posted. */
  facts() {
    const path = flag("report") ?? die("facts needs --report <file>");
    const report = readReport(path);
    const top = Number(flag("top") ?? 5);
    const count = Math.min(top, report.ranked?.length ?? 0);
    if (!count) die("the report ranks no game");
    console.log(
      "A caption calls the human bro and the AI the bot, never a player's name (Nil, 2026-10-26; the style is in DIRECTOR.md). Each seat's colour in the video follows its name.\n",
    );
    for (let rank = 1; rank <= count; rank++) {
      let c;
      try {
        c = candidateFromReport(report, rank);
      } catch (err) {
        console.log(`rank ${rank}: not usable - ${err.message}\n`);
        continue;
      }
      console.log(
        `rank ${rank}: ${seatsLine(c)}, ${c.variant}, ${c.movesCount} plies`,
      );
      console.log(`  ${pickMarksLine(c.gameId)}`);
      for (const f of c.facts) console.log(`  ${f}`);
      // For the edit list: 0-based plies, cells after the ply, and the walls
      // that caused the jump (marked *) in the notation a zoom frame takes.
      for (const l of directorLines(c)) console.log(`  ${l}`);
      console.log("");
    }
  },

  async pick() {
    if (has("caption") || has("title")) {
      die(
        "pick takes no --caption or --title: Wall Game Growth writes the post text (copy)",
      );
    }
    let item;
    if (flag("from")) {
      if (flag("report")) die("pick takes --report or --from, not both");
      item = await app("POST", "/api/daily/pick", {
        carriedFrom: flag("from"),
        style: flag("style"),
      });
    } else {
      const path =
        flag("report") ?? die("pick needs --report <file> (or --from <item>)");
      const report = readReport(path);
      const gameId = flag("game");
      if (gameId && flag("rank")) die("pick takes --rank or --game, not both");
      const rank = Number(flag("rank") ?? 1);
      // Send only the chosen entry: the full report holds every position's
      // score. --game takes a game by id, from any day's report.
      const slim = {
        kind: report.kind,
        createdAt: report.createdAt,
        ranked: gameId
          ? (report.ranked ?? []).filter((e) => e.gameId === gameId)
          : report.ranked?.slice(0, rank),
      };
      item = await app("POST", "/api/daily/pick", {
        report: slim,
        reportFile: basename(path),
        ...(gameId ? { gameId } : { rank }),
        style: flag("style"),
      });
    }
    console.log(`picked: ${item.id}`);
    const gid = item.candidate?.gameId;
    if (gid) {
      console.log(pickMarksLine(gid));
      if (pickMarksOf(gid)?.out)
        console.log(
          "NOTE: the pick marks say OUT (a known pick rule fails); discard it before any script unless you overrule the mark",
        );
    }
    for (const o of item.sameGame) {
      console.log(
        `NOTE: another video of this game is ${o.id} (${o.state}); only one of them can be approved`,
      );
    }
    console.log(await itemSummary(item.id));
  },

  /**
   * The director records the independent review of the item's final video:
   * who, pass or fail, and the notes. `copy` and review need a pass.
   */
  async vet() {
    const id = itemFlag();
    const videoSha256 =
      flag("video") ?? die("vet needs --video <sha256 of the MP4 reviewed>");
    const reviewer =
      flag("reviewer") ?? die('vet needs --reviewer "<who reviewed it>"');
    const verdict = flag("verdict") ?? die("vet needs --verdict pass|fail");
    const file = flag("notes-file");
    if (file && !existsSync(file)) die(`vet: no file ${resolve(file)}`);
    const notes =
      (file ? readFileSync(file, "utf8") : flag("notes")) ??
      die('vet needs --notes "<text>" or --notes-file <file>');
    // Once, a vet was stored with only its notes' path (v-2026-12-24-1).
    if (!file && notes.startsWith("/") && existsSync(notes.trim())) {
      die(`vet: --notes is a file's path; give it as --notes-file ${notes}`);
    }
    const item = await app("POST", "/api/daily/vet", {
      item: id,
      videoSha256,
      reviewer,
      verdict,
      notes,
    });
    console.log(vetLines(item).join("\n"));
    if (file && item.vets.at(-1).verdict === "pass") {
      const gone = dropVetScratch(id, file);
      if (gone) console.log(`  deleted ${gone}: its notes are stored`);
    }
  },

  /**
   * Sync Nil's review asks now (review-asks.mjs): the Director runs it when
   * Nil answers an ask, so the app reads and applies his answer at once
   * (the app also syncs each minute). Prints what it did and each item's
   * last ask.
   */
  async asks() {
    if (has("apply")) {
      const r = await app("POST", "/api/daily/asks/apply", {
        item: itemFlag(),
        ask: flag("ask") ?? die("asks --apply needs --ask <the ask id>"),
        as:
          flag("as") ??
          die(
            "asks --apply needs --as approve|revise-reopen|revise-post|discard",
          ),
        readBy: flag("by") ?? "Wall Game Director",
      });
      const last = r.item.reviews.at(-1);
      console.log(
        `${r.item.id}: Nil's words on ask ${last.askId} applied as ${last.action}${r.item.fixedApproval?.askId === last.askId ? " and post (the approval of the fixed render is armed)" : ""}, read by ${last.readBy}; state ${r.item.state}`,
      );
      return;
    }
    const again = has("again") ? itemFlag() : null;
    const did = await app(
      "POST",
      "/api/daily/asks/sync",
      again ? { again } : {},
    );
    console.log(askLines(did).join("\n"));
  },

  /** Run by Wall Game Growth: its copy block for an item's video. */
  async copy() {
    const id = itemFlag();
    const path = flag("file") ?? die("copy needs --file <the copy block>");
    const copyVersion =
      flag("copy-version") ??
      die(
        "copy needs --copy-version <Growth's copy style, e.g. growth-copy-1>",
      );
    if (!existsSync(path)) die(`copy: no file ${resolve(path)}`);
    await app("POST", "/api/daily/copy", {
      item: id,
      text: readFileSync(path, "utf8"),
      copyVersion,
    });
    console.log(await itemSummary(id));
  },

  async render() {
    const id = itemFlag();
    await speakFirst(id, undefined);
    const { jobId } = await app("POST", "/api/daily/render", {
      item: id,
      force: has("force"),
      live: has("live"),
    });
    console.log(`render ${jobId} queued`);
    if (!has("wait")) return;
    // The app is on this box: a read each second at most costs nothing and
    // saves the director up to a poll's wait (Wall Game Director, 2026-10-29).
    const wait = waits();
    for (;;) {
      await wait();
      const k = await appRead(`/api/daily/item?id=${encodeURIComponent(id)}`);
      if (k.render?.jobId !== jobId || k.render.finishedAt) {
        return console.log(await itemSummary(id));
      }
    }
  },

  /**
   * One preview, or one for each --edl (variants of one game, Wall Game
   * Director, 2026-10-29: try 3-5 ideas at once and pick). All are queued
   * first, so the 4090 never waits for the director between them; then
   * each prints as it is done, in the order given. A list that the app
   * refuses (a typo in a variant) prints why and the others go on.
   */
  async preview() {
    const draft = has("draft");
    const plies =
      flag("plies") ??
      (draft ? undefined : die("preview needs --plies FROM..TO, or --draft"));
    const kind = draft ? "quick look" : "preview";
    const item = itemFlag();
    const paths = flagsAll("edl");
    const lists = paths.length
      ? paths.map((path) => ({
          path,
          edl: JSON.parse(readFileSync(path, "utf8")),
        }))
      : [{ path: null, edl: null }];
    const queued = [];
    let failed = 0;
    for (const { path, edl } of lists) {
      const name = path ? ` (${basename(path)})` : "";
      await speakFirst(item, edl ?? undefined);
      const { ok, status, json } = await appTry("POST", "/api/daily/preview", {
        item,
        ...(plies !== undefined && { plies }),
        ...(edl && { edl }),
        ...(draft && { draft }),
      });
      if (!ok) {
        console.error(`${kind}${name} refused: ${json.error ?? status}`);
        failed += 1;
        continue;
      }
      console.log(`${kind} ${json.previewId} queued${name}`);
      queued.push({ previewId: json.previewId, path });
    }
    for (const { previewId, path } of queued) {
      let said = null;
      const wait = waits();
      for (;;) {
        await wait();
        const p = await appRead(
          `/api/daily/preview?id=${encodeURIComponent(previewId)}`,
        );
        const name = path ? ` (${basename(path)})` : "";
        // A preview that waits for the 4090 (in the app's queue, or already
        // in desktop-run's line) says why, once a reason.
        if (p.progress?.startsWith(WAITS) && p.progress !== said) {
          console.log(`${kind} ${previewId}${name}: ${p.progress}`);
          said = p.progress;
        }
        if (p.state === "failed") {
          console.error(`${kind} ${previewId}${name} failed: ${p.error}`);
          failed += 1;
          break;
        }
        if (p.state === "done") {
          const of = p.plies ? `plies ${p.plies}` : "the whole list";
          console.log(
            [
              `${kind} of ${of}${name}: ${p.video.path} (${p.video.durationSeconds ?? "?"} s, ${(p.video.bytes / 1e6).toFixed(1)} MB${draft ? ", 15 fps, 540x960" : ""}). Not the item's video: the item did not change.${draft ? " A clean quick look is not a clean render." : ""}`,
              ...timingLines(p.timings),
            ].join("\n"),
          );
          break;
        }
      }
    }
    if (failed) die(`${failed} of ${lists.length} ${kind}s failed`);
  },

  async direct() {
    const id = itemFlag();
    const path = flag("edl") ?? die("direct needs --edl <edl.json>");
    const edl = JSON.parse(readFileSync(path, "utf8"));
    const claimRiskOk = flag("claim-risk-ok")?.split(",") ?? [];
    const noLint = has("no-lint");
    const what = flag("what");
    // R1: a list that cannot render is never stored.
    const linted = noLint ? null : await lintOf(id, edl, claimRiskOk);
    if (linted && lintStops(linted).length) {
      die(`${basename(path)} is not stored: the lint stops it (see above)`);
    }
    await app("POST", "/api/daily/direct", {
      item: id,
      edl,
      claimRiskOk,
      ...(what != null ? { what } : {}),
      ...(linted ? { lint: linted.lintId } : { noLint: true }),
    });
    console.log(await itemSummary(id));
  },

  async lint() {
    const id = itemFlag();
    const path = flag("edl");
    if (has("force") && !has("capture")) {
      die("--force goes with --capture: a lint from the capture adds no view");
    }
    const rec = await lintOf(
      id,
      path ? JSON.parse(readFileSync(path, "utf8")) : undefined,
      flag("claim-risk-ok")?.split(",") ?? [],
      { capture: has("capture"), force: has("force") },
    );
    if (lintStops(rec).length) process.exitCode = 1;
  },

  async queue() {
    const n = Number(flag("review-target"));
    if (!Number.isInteger(n)) die("queue needs --review-target <N>");
    const q = await app("POST", "/api/daily/queue", { reviewTarget: n });
    console.log(`review target: ${q.reviewTarget}`);
  },

  async post() {
    const id = itemFlag();
    const confirmNotPosted = flag("confirm-not-posted")?.split(",") ?? [];
    const byApi = flag("by-api")?.split(",") ?? [];
    const r = await app("POST", "/api/daily/post", {
      itemId: id,
      confirmNotPosted,
      byApi,
    });
    console.log(`${id}: ${r.kind}`);
    for (const p of r.platforms) {
      const x = r.posts[p];
      console.log(
        `  ${p}: ${x?.ok ? `posted ${x.url ?? x.postId ?? ""}`.trim() : x?.uncertain || x?.pending ? `UNCERTAIN (${x.error ?? "no answer"})` : `failed (${x?.error ?? "not tried"})`}`,
      );
    }
    for (const [p, why] of Object.entries(r.notApplicable ?? {})) {
      console.log(`  ${p}: not applicable (${why})`);
    }
    for (const [p, why] of Object.entries(r.held ?? {})) {
      console.log(`  ${p}: not retried (${why})`);
    }
  },

  async tiktok() {
    if (has("lost")) {
      const by = flag("by") ?? die('tiktok --lost needs --by "<who>"');
      const r = await app("POST", "/api/daily/tiktok/lost", { by });
      console.log(
        `tiktok: ${r.publishId} marked lost by ${by}; the next slot sends a draft`,
      );
      return;
    }
    const t = await app("GET", "/api/daily/tiktok");
    if (t.error) die(`tiktok: ${t.error}`);
    const r = t.lastRead;
    console.log(
      [
        t.waitingPublishId
          ? `tiktok: a draft waits since ${t.waitingSince} (${t.waitingPublishId})`
          : "tiktok: no draft waits; the next slot sends one",
        `  last posted by Nil: ${t.lastPostedAt ?? "not seen yet"}`,
        r
          ? `  last read ${r.at}: ${r.error ?? r.status ?? "no status"}${r.failingSince ? ` (reads fail since ${r.failingSince})` : ""}`
          : "  no status read yet",
      ].join("\n"),
    );
  },

  async slot() {
    if (!has("now")) die("slot needs --now (a slot now, by hand)");
    const by = flag("by") ?? die('slot --now needs --by "<your agent name>"');
    const r = await app("POST", "/api/daily/slot-now", { by });
    console.log(
      `slot by hand: ${r.itemId ?? "no item"} ${r.outcome}${r.platforms ? ` (${r.platforms.join(", ")})` : ""}`,
    );
    console.log(
      "  Wall Game Growth gets the slot message, as for a timed slot",
    );
    if (r.outcome !== "posted") process.exitCode = 1;
  },

  async hold() {
    const id = itemFlag();
    const by = flag("by") ?? undefined;
    if (has("release")) {
      await app("POST", "/api/daily/hold", { item: id, release: true, by });
      console.log(`${id}: hold released; it posts in its turn`);
      return;
    }
    const why = flag("why") ?? die('hold needs --why "<reason>" or --release');
    await app("POST", "/api/daily/hold", { item: id, why, by });
    console.log(`${id} held, approval kept: ${why}`);
  },

  async "x-on"() {
    const id = itemFlag();
    const by = flag("by") ?? die('x-on needs --by "<your agent name>"');
    await app("POST", "/api/daily/unpause", { item: id, platform: "x", by });
    console.log(
      `${id}: opted in to X; it posts to X at its slot if X is due (48 h gap)`,
    );
  },

  async "x-off"() {
    const id = itemFlag();
    const by = flag("by") ?? die('x-off needs --by "<your agent name>"');
    await app("POST", "/api/daily/unpause", {
      item: id,
      platform: "x",
      by,
      off: true,
    });
    console.log(`${id}: X opt-in removed; X stays paused for it`);
  },

  async "approve-fixed"() {
    const id = itemFlag();
    const ask =
      flag("ask") ??
      die("approve-fixed needs --ask <the id of Nil's revise ask>");
    const r = await app("POST", "/api/daily/approve-fixed", {
      item: id,
      ask,
      by: flag("by") ?? undefined,
      answer: flag("answer") ?? undefined,
    });
    console.log(
      r.approved
        ? `${id} approved from Nil's revise (ask ${ask}); no ask opened. His words: ${JSON.stringify(r.item.approval.fixed.words)}`
        : `${id}: approval armed from Nil's revise (ask ${ask}); the app approves it when it is in review, and opens no ask for it. Now: ${r.waits}`,
    );
  },

  async drop() {
    const id = itemFlag();
    const why = flag("why") ?? die('drop needs --why "<reason>"');
    await app("POST", "/api/daily/drop", { item: id, why });
    console.log(`${id} dropped: ${why}`);
  },

  async storyboard() {
    const c = await itemNamed(itemFlag());
    const result = storyboardOf(c, flag("edl") && resolve(flag("edl")));
    console.log(
      `storyboard: ${result.png} (${result.plies} plies). Open it before you write the edit list.`,
    );
  },

  async ship() {
    const passed = await ship({
      office,
      appBase: await appBase(),
      appName: APP_NAME,
      to: flag("to") ?? die("ship needs --to <a commit on main>"),
      say: (line) => console.log(line),
    });
    if (!passed) process.exit(1);
  },

  async sheet() {
    const c = await itemNamed(itemFlag());
    if (isSpecial(c)) {
      die(
        `${c.id} is a special item: it has no contact sheet; its vet alone lets it into review (crew.mjs vet-prompt --item ${c.id})`,
      );
    }
    const sheet = c.render?.sheet ?? die(`${c.id} has no contact sheet yet`);
    console.log(`contact sheet: ${sheet.path}`);
    console.log(`  sha256 ${sheet.sha256} (give it to check --sheet)`);
    sheet.stills.forEach((x, i) =>
      console.log(
        `  still ${i + 1}: ply ${x.ply} ${x.kind}${x.sound ? ` + ${x.sound}` : ""}`,
      ),
    );
    // The event strips: when each sound starts against its move's landing,
    // and four frames around each event (strips.mjs). Made once per render.
    const strips = await stripsOf(c);
    if (!strips) {
      console.log("event strips: none (this render has no timeline)");
    } else {
      for (const line of strips.lines) console.log(`  ${line}`);
      console.log(`event strips: ${strips.path} (open it with the sheet)`);
    }
    // A failed measure fails the check whatever the stills show, so the
    // director sees it before writing verdicts.
    for (const l of measureLines(c.render.quality)) console.log(l);
    for (const l of storyWarning(c.render.video)) console.log(l);
  },

  async check() {
    const path =
      flag("verdicts") ?? die("check needs --verdicts <file>: one per still");
    // The sheet the director looked at, as `sheet` printed it: the app
    // refuses the check if the current render has another sheet.
    const sheetSha256 =
      flag("sheet") ?? die("check needs --sheet <sha256 that `sheet` printed>");
    const id = itemFlag();
    await app("POST", "/api/daily/check", {
      item: id,
      sheetSha256,
      stills: JSON.parse(readFileSync(path, "utf8")),
    });
    console.log(await itemSummary(id));
  },

  /**
   * Nil's feedback, oldest first: read the recent rows before you direct.
   * A row is a review action; the rows from before the review queue are
   * his answers to the daily asks.
   */
  async feedback() {
    const last = Number(flag("last") ?? 10);
    const rows = await app("GET", `/api/daily/feedback?last=${last}`);
    if (rows.length === 0) return console.log("no feedback yet");
    for (const r of rows) console.log(feedbackLines(r).join("\n"));
  },

  async log() {
    const rows = await app(
      "GET",
      `/api/daily/post-log${has("dry-run") ? "?dryRun=1" : ""}`,
    );
    for (const r of rows) console.log(JSON.stringify(r));
    if (!rows.length) console.log("(empty)");
  },

  async "auth-check"() {
    const platform = flag("platform");
    if (platform !== "x" && platform !== "instagram")
      die("auth-check needs --platform x|instagram");
    const r = await app(
      "GET",
      `/api/daily/auth-check?platform=${encodeURIComponent(platform)}`,
    );
    if (r.missing.length) console.log(`missing: ${r.missing.join(", ")}`);
    if (r.shape) {
      for (const [name, f] of Object.entries(r.shape)) {
        console.log(
          `${name}: ${f.set ? "set" : "NOT SET"}${f.whitespaceAtAnEnd ? ", WHITESPACE AT AN END" : ""}`,
        );
      }
    }
    if (r.app) {
      console.log(
        `x key pair: HTTP ${r.app.status} (${r.app.ok ? "valid" : "NOT accepted"})`,
      );
    }
    if (!r.result) {
      console.log(`${platform}: not called (its own secrets are missing)`);
      return;
    }
    console.log(`${platform}: ${JSON.stringify(r.result)}`);
  },

  /*
    The director's tools (tools.mjs): each reads one video (--item ID, the
    item's current video; --preview ID; or --video FILE) and writes only in
    /tmp/daily-tools. None of them changes an item.
  */
  async scan() {
    await runTool(tools.scan, { every: numberFlag("every", 1.5) });
  },

  async strip() {
    await runTool(tools.strip, {
      from: numberFlag("from") ?? die("strip needs --from T (s)"),
      seconds: numberFlag("seconds") ?? die("strip needs --seconds D"),
      fps: numberFlag("fps", 4),
    });
  },

  /**
   * --box X,Y,W,H, or --cell e7 [--radius N] (an item's render only: its
   * grid and timeline say where the cell is and whether the board is at
   * rest).
   */
  async crop() {
    const at = numberFlag("at") ?? die("crop needs --at T (s)");
    if (flag("box") && flag("cell"))
      die("crop takes --box or --cell, not both");
    if (!flag("cell")) {
      return runTool(tools.crop, {
        at,
        box: flag("box") ?? die("crop needs --box X,Y,W,H or --cell e7"),
      });
    }
    if (!flag("item") || flag("preview") || flag("video")) {
      die("--cell reads the grid of an item's render: --item ID only");
    }
    // One read: the grid, the timeline and the video of one render.
    const c = await itemNamed(flag("item"));
    const grid =
      c.render?.grid ??
      die(
        `${c.id}'s render has no board grid (a style other than wallz, or a render from before the grid): use --box`,
      );
    const timeline =
      c.render.timeline ??
      die(
        `${c.id}'s render has no timeline, so a zoom cannot be told: use --box`,
      );
    await runTool(
      tools.crop,
      {
        at,
        cell: {
          cell: flag("cell"),
          radius: numberFlag("radius", 1),
          grid,
          timeline,
          coldOpen: c.edl?.doc?.coldOpenPly != null,
        },
      },
      itemVideo(c),
    );
  },

  async audio() {
    await runTool(tools.audio, {
      from: numberFlag("from"),
      seconds: numberFlag("seconds"),
    });
  },

  async fullcheck() {
    await runTool(tools.fullcheck, {});
  },

  async "loudness-ab"() {
    await runTool(tools.loudnessAb, {
      target: numberFlag("target", tools.FEED_LUFS),
    });
  },

  /**
   * Phase 1 (SCRIPT.md): the draft of the item's script, for the director
   * to complete. From the list (--edl F, or the stored one) and its lint,
   * which gives each ply's second when the renderer reports its timeline.
   * Writes a new file; never one that exists.
   */
  async script() {
    const c = await itemNamed(itemFlag());
    if (isSpecial(c)) {
      die(
        `${c.id} is a special item: it has no edit list, so there is no draft. Write its script by hand, with a section that starts with a line "VET CHECKS" (or a markdown heading "## VET CHECKS") (the checks vet-prompt gives the vet), then: script-review-prompt --item ${c.id} --script <file>`,
      );
    }
    const out = resolve(
      flag("out") ?? join(tmpdir(), "daily-scripts", `${c.id}.script.txt`),
    );
    if (existsSync(out)) {
      die(`${out} exists: complete it, or give --out for a new file`);
    }
    let edl = c.edl?.doc ?? null;
    if (flag("edl")) {
      const checked = validateEdl(
        JSON.parse(readFileSync(flag("edl"), "utf8")),
      );
      if (!checked.ok) die(`--edl: ${checked.errors.join("; ")}`);
      edl = checked.edl;
    }
    let timeline = null;
    let timesNote = "no list yet: give --edl to get each ply's second";
    if (edl) {
      const rec = await lintRecord(
        c.id,
        flag("edl") ? edl : undefined,
        [],
        (line) => console.log(line),
      );
      timeline = rec.state === "done" ? timelineOf(rec.lint?.timeline) : null;
      timesNote = timeline
        ? "from the lint of this list"
        : rec.state !== "done"
          ? `the lint failed (${rec.error}), so no times`
          : rec.skipped
            ? `no times: ${rec.skipped}`
            : "no times: the render kit's lint gives no timeline yet";
    }
    rules();
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(
      out,
      scriptDraft({
        item: c,
        edl,
        timeline,
        timesNote,
        checklist: scriptChecklist(brief("SCRIPT.md")),
        recent: await recentWindow(c.id),
      }) + "\n",
    );
    console.log(
      `script draft: ${out}\n  complete every <...> and ? and tick the checklist, then: script-review-prompt --item ${c.id} --script ${out}`,
    );
  },

  /**
   * The script review brief (SCRIPT-REVIEW.md) and its inputs, ready to
   * paste into a fresh reviewer: the script, a storyboard, the facts, the
   * list, the other videos of the batch and a NOTES file.
   */
  async "script-review-prompt"() {
    const c = await itemNamed(itemFlag());
    const script = resolve(
      flag("script") ?? die("script-review-prompt needs --script <file>"),
    );
    if (!existsSync(script)) die(`no file ${script}`);
    const scratch = scratchDir("daily-script-review", c.id);
    let edl = null;
    if (flag("edl")) edl = resolve(flag("edl"));
    else if (c.edl) {
      edl = join(scratch, "edl.json");
      writeFileSync(edl, c.edl.text);
    }
    const board = storyboardOf(c, edl ?? undefined);
    const { items } = await app("GET", "/api/daily/state");
    console.log(
      [
        brief("SCRIPT-REVIEW.md"),
        "",
        `## Your task: item ${c.id}, game ${c.gameId}`,
        `- SCRIPT: ${script}`,
        `- STORYBOARD: ${board.png} (${board.plies} plies)`,
        `- LIST: ${edl ?? (isSpecial(c) ? `none: a special item, a video made outside the renderer, of the posted ${c.source.specialFrom}` : "none yet (the script comes first)")}`,
        `- RULES: ${rules()}`,
        `- PLAYERS: ${seatsLine(c.candidate)}`,
        ...broLine(
          c.candidate,
          edl && JSON.parse(readFileSync(edl, "utf8")),
        ).map((l) => `  ${l}`),
        "- FACTS (plies 0-based in the director lines):",
        ...c.candidate.facts.map((f) => `  - ${f}`),
        ...directorLines(c.candidate).map((l) => `  - ${l}`),
        "- BATCH (the other videos in draft or review):",
        ...batchLines(items, c.id).map((l) => `  ${l}`),
        `- NOTES: ${join(scratch, "notes.txt")} (write your findings here)`,
      ].join("\n"),
    );
  },

  /**
   * Record the script review: the script file, the verdict and the notes.
   * `render` needs the latest one since the pick or the last revise to
   * pass.
   */
  async "script-review"() {
    const id = itemFlag();
    const read = (name) => {
      const path = resolve(
        flag(name) ?? die(`script-review needs --${name} <file>`),
      );
      if (!existsSync(path)) die(`script-review: no file ${path}`);
      return readFileSync(path, "utf8");
    };
    const script = read("script");
    const notes = read("notes-file");
    const reviewer =
      flag("reviewer") ??
      die('script-review needs --reviewer "<who reviewed it>"');
    const verdict =
      flag("verdict") ?? die("script-review needs --verdict pass|fail");
    const item = await app("POST", "/api/daily/script-review", {
      item: id,
      script,
      reviewer,
      verdict,
      notes,
    });
    const r = item.scriptReviews.at(-1);
    console.log(
      `${id}: script review ${r.verdict} by ${r.reviewer}, script ${r.scriptSha256.slice(0, 12)}. ${r.verdict === "pass" ? (isSpecial(item) ? `Its video may come in: crew.mjs special --item ${id} --video <mp4> --sources <file> --screen <mp4>.` : "The item may render.") : isSpecial(item) ? "No video until a review of a fixed script passes." : "No render until a review of a fixed script passes."}`,
    );
  },

  /**
   * A lint-forced text fix of the passed script, so the stored script
   * matches the video: the whole fixed file, who made it and the lint line.
   */
  async "script-unchanged"() {
    const id = itemFlag();
    const why =
      flag("why") ??
      die('script-unchanged needs --why "<why the revise changes no story>"');
    const by =
      flag("by") ?? die('script-unchanged needs --by "<who decided it>"');
    const item = await app("POST", "/api/daily/script-unchanged", {
      item: id,
      by,
      why,
    });
    const r = currentScriptReview(item);
    console.log(
      `${id}: script unchanged after Nil's revise (${r.carried.revisedAt}), by ${by}; it carries the review of ${r.carried.from}, script ${r.scriptSha256.slice(0, 12)}. render may go on.`,
    );
  },

  async "script-fix"() {
    const id = itemFlag();
    const path = resolve(
      flag("script") ?? die("script-fix needs --script <file>"),
    );
    if (!existsSync(path)) die(`script-fix: no file ${path}`);
    const why =
      flag("why") ??
      die('script-fix needs --why "<the lint line that forced the change>"');
    const by = flag("by") ?? die('script-fix needs --by "<who made it>"');
    const before = await itemNamed(id);
    const was = currentScriptReview(before);
    const item = await app("POST", "/api/daily/script-fix", {
      item: id,
      script: readFileSync(path, "utf8"),
      by,
      why,
    });
    const now = scriptText(currentScriptReview(item));
    const lines = (t) => t.split("\n");
    const [oldLines, newLines] = [scriptText(was).script, now.script].map(
      (t) => new Set(lines(t)),
    );
    const removed = [...oldLines].filter((l) => !newLines.has(l));
    const added = [...newLines].filter((l) => !oldLines.has(l));
    console.log(
      [
        `${id}: script text fix by ${by} on the review ${was.verdict} by ${was.reviewer} (${was.at}), script now ${now.scriptSha256.slice(0, 12)}; the review stands.`,
        `  why: ${why}`,
        `  ${removed.length} line(s) out, ${added.length} line(s) in:`,
        ...removed.map((l) => `  - ${l}`),
        ...added.map((l) => `  + ${l}`),
      ].join("\n"),
    );
  },

  /**
   * The vet brief (VET-BRIEF.md) and the item's inputs, ready to paste
   * into a fresh reviewer: it reads the final video, so the item needs one.
   */
  async "vet-prompt"() {
    const c = await itemNamed(itemFlag());
    if (isSpecial(c)) return specialVetCommand(c);
    const video = c.render?.video ?? die(`${c.id} has no video yet: render it`);
    const sheet = c.render.sheet ?? die(`${c.id} has no contact sheet yet`);
    const scratch = scratchDir("daily-vet", c.id);
    const edl = join(scratch, "edl.json");
    writeFileSync(edl, c.edl.text);
    const strips = await stripsOf(c);
    const board = storyboardOf(c, edl);
    const revises = c.reviews.filter((r) => r.action === "revise");
    // The approved story (phase 1) that the render passed under: the
    // render vet checks the video against it, not the story itself.
    if (scriptAfterRender(c)) {
      const r = c.scriptReviews.at(-1);
      die(
        `${c.id}: a script review (${r.verdict} by ${r.reviewer}, ${r.at}) came after this render, so the video tells an older story: render again from the current script`,
      );
    }
    const script = renderScriptReview(c);
    const scriptFile = join(scratch, "script.txt");
    const scriptNotes = join(scratch, "script-review.txt");
    const text = script ? scriptText(script) : null;
    if (script) {
      writeFileSync(scriptFile, text.script);
      writeFileSync(scriptNotes, script.notes);
    }
    console.log(
      [
        brief("VET-BRIEF.md"),
        "",
        `## Your task: item ${c.id}, game ${c.gameId}`,
        `- VIDEO: ${video.path} (sha256 ${video.sha256}, ${video.durationSeconds ?? "?"} s)`,
        `- SHEET: ${sheet.path}`,
        `- STRIPS: ${strips ? strips.path : "none (this render has no timeline)"}`,
        `- EDL: ${edl} (the stored list, sha256 ${c.edl.sha256})`,
        `- STORYBOARD: ${board.png} (${board.plies} plies)`,
        script
          ? `- SCRIPT: ${scriptFile} (the approved script, ${script.verdict} by ${script.reviewer} at ${script.at}${text.fix ? `, with a text fix after the review by ${text.fix.by} at ${text.fix.at}, forced by the lint: ${JSON.stringify(text.fix.why)}` : ""}; its review notes: ${scriptNotes})`
          : "- SCRIPT: none recorded (this item rendered before phase 1)",
        `- RULES: ${rules()}`,
        `- SILENCE (the render's measure of the final track): ${c.render.quality?.silence?.note ?? "not measured (a render before the measure)"}`,
        `- PLAYERS: ${seatsLine(c.candidate)}`,
        ...broLine(c.candidate, c.edl.doc).map((l) => `  ${l}`),
        "- THE GAME (the winner and how):",
        ...c.candidate.facts.map((f) => `  - ${f}`),
        revises.length
          ? "- NIL'S REVISE NOTES, word for word:"
          : "- NIL'S REVISE NOTES: none",
        ...revises.map((r) => `  - ${r.at}: ${JSON.stringify(r.notes ?? "")}`),
        ...(c.reviews.at(-1)?.action === "revise" && c.edl?.changed
          ? [
              `- CHANGED (the Director, on direct): ${JSON.stringify(c.edl.changed.what)}. Check the WHOLE video: a fault anywhere fails it.`,
            ]
          : []),
        `- NOTES: ${join(scratch, "notes.txt")} (write your findings here)`,
        `- SCRATCH: ${scratch} (your frames and files)`,
      ].join("\n"),
    );
  },

  /** Growth's camera video of a real board (store.addRealBoard). */
  async "real-board"() {
    const need = (name, what) =>
      flag(name) ?? die(`real-board needs --${name} ${what}`);
    const file = resolve(need("file", "<the copy block>"));
    if (!existsSync(file)) die(`real-board: no file ${file}`);
    const item = await app("POST", "/api/daily/real-board", {
      video: resolve(need("video", "<mp4>")),
      text: readFileSync(file, "utf8"),
      copyVersion: need("copy-version", "<Growth's copy style>"),
      nilYes: need("nil-yes", '"<when and where Nil said yes>"'),
      by: need("by", '"<your agent name>"'),
    });
    console.log(await itemSummary(item.id));
  },

  /**
   * A special item (store.mjs ITEM_KINDS): --from makes the draft; --item
   * with --video and --sources gives it its video, after its script
   * review passed (store.attachSpecial). Two steps, because the script
   * review needs the item first.
   */
  async special() {
    if (flag("from")) {
      if (flag("item") || flag("video") || flag("sources")) {
        die(
          "special --from makes the item; its video comes after its script review passes: special --item ID --video F --sources F --screen F",
        );
      }
      const item = await app("POST", "/api/daily/special", {
        from: flag("from"),
      });
      console.log(
        `special item: ${item.id} (game ${item.gameId}, from the posted ${flag("from")})\n  next: write its script with a section that starts with a line "VET CHECKS" (or a markdown heading "## VET CHECKS"), get it reviewed (script-review-prompt, script-review), then: special --item ${item.id} --video <mp4> --sources <file> --screen <mp4>`,
      );
      return;
    }
    const id =
      flag("item") ??
      die("special needs --from <posted item> or --item <special item>");
    const file = (name) =>
      resolve(
        flag(name) ??
          die(
            `special --item needs --${name} <file>: --video F --sources F --screen F`,
          ),
      );
    await app("POST", "/api/daily/special/video", {
      item: id,
      video: file("video"),
      sources: file("sources"),
      screen: file("screen"),
    });
    console.log(await itemSummary(id));
  },
};

/**
 * vet-prompt for a special item: no game checks, the checks of its
 * script's VET CHECKS section (script.mjs specialVetPrompt).
 */
const specialVetCommand = (c) => {
  if (!c.render) {
    die(
      `${c.id} has no video yet: crew.mjs special --item ${c.id} --video <mp4> --sources <file> --screen <mp4>`,
    );
  }
  if (scriptAfterRender(c)) {
    const r = c.scriptReviews.at(-1);
    die(
      `${c.id}: a script review (${r.verdict} by ${r.reviewer}, ${r.at}) came after this video, so the video tells an older story: attach a video of the current script (crew.mjs special)`,
    );
  }
  const review =
    renderScriptReview(c) ??
    die(`${c.id}: the script review its video came in under is not on record`);
  const text = scriptText(review);
  const checks =
    vetChecks(text.script) ??
    die(
      `${c.id}'s script has no VET CHECKS section: the Director adds one (a line "VET CHECKS" (or a markdown heading "## VET CHECKS"), then one check a line) with crew.mjs script-fix, then runs vet-prompt again`,
    );
  const scratch = scratchDir("daily-vet", c.id);
  const scriptFile = join(scratch, "script.txt");
  const scriptNotesFile = join(scratch, "script-review.txt");
  const sourcesFile = join(scratch, "sources.txt");
  writeFileSync(scriptFile, text.script);
  writeFileSync(scriptNotesFile, review.notes);
  writeFileSync(sourcesFile, c.render.sources.text);
  console.log(
    specialVetPrompt({
      item: c,
      checks,
      scriptFile,
      scriptNotesFile,
      sourcesFile,
      review,
      fix: text.fix,
      notesFile: join(scratch, "notes.txt"),
      scratch,
    }).join("\n"),
  );
};

/** The commands' names, for the test that COMMAND_FLAGS names each one. */
export const COMMAND_NAMES = Object.keys(commands);

if (isMain(import.meta)) {
  if (!commands[command]) die(`commands: ${Object.keys(commands).join(", ")}`);
  const faults = flagFaults(command, argv.slice(1), commandFlags);
  if (faults.length > 0) die(faults.join("\n"));
  await commands[command]();
}
