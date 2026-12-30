/**
 * Turn a finished Wall Game into a video you can post.
 *
 * Board task f89e649f. Takes a past-game URL, plays the game back through the
 * real replay page in real Chrome, and writes an mp4 sized for a phone feed:
 * a VS screen, the moves at a chosen pace, and a winner card.
 *
 *   bun scripts/game-video/render-game-video.mjs --game https://wallgame.io/game/v5P09s6K
 *   bun scripts/game-video/render-game-video.mjs --game v5P09s6K --seconds-per-move 0.5
 *   bun scripts/game-video/render-game-video.mjs --game v5P09s6K --aspect square
 *   bun scripts/game-video/render-game-video.mjs --game v5P09s6K --music a-legend
 *
 * Bun, not Node: the race counter imports race-replay.ts and shared/domain,
 * which are TypeScript.
 *
 * IT IS NOT READ-ONLY, AND AN EARLIER VERSION OF THIS COMMENT CLAIMED IT WAS.
 * GET /api/games/:id runs `UPDATE games SET views = views + 1`
 * (server/db/game-queries.ts:429), so every look at a replay is a production
 * write. This tool loads the replay page exactly ONCE per render, so it costs
 * exactly ONE view - the same one any person opening that link would cost.
 *
 * It used to cost three: a separate API fetch of its own, the page's fetch, and
 * a second page load to raise the capture resolution. Measured on 2026-08-20,
 * that put 38 views on one of Nil's own games in a single session. The fetch is
 * gone - the renderer now reads the response the PAGE already made - and the
 * capture scale is fixed so there is no second load.
 *
 * It still creates nothing and joins nothing. It renders finished games only.
 *
 * WHY IT DRIVES THE REAL PAGE. Every pixel of board, pawn and wall in the
 * output is a screenshot of the shipped replay page. Nothing here re-draws the
 * game, so the video cannot disagree with the product - a new variant, a new
 * theme or a new pawn arrives in the video for free. This file owns only what
 * the product has no opinion about: the aspect ratio, the VS screen, the name
 * plates, the end card and the pace.
 *
 * The same rule covers the portraits. The player card picks its pawn's file
 * (frontend/src/lib/pawn-style.ts); this script reads that image's src off the
 * rendered card and composes it again, larger. It does not keep its own table
 * of looks or colours, because a second table is the mechanism Nil ruled out on
 * 2026-08-16.
 *
 * The three sounds that are not the site's own live in one table, SOUNDS,
 * further down. That is the only place to change them.
 *
 * THE MIX IS SETTLED AND IS NOT A PER-RENDER CHOICE. The levels, the fades,
 * the frame rate and the capture scale were arrived at over about eight rounds
 * with Nil's ear and are NAMED CONSTANTS, not flags. A flag is a promise that
 * the value is the caller's to move; these are not, and a future reader who
 * saw --win-gain would reasonably assume otherwise. Change the constant if the
 * sound is wrong, and expect to justify it to the person who tuned it.
 *
 * Needs: playwright-core with Playwright's Chromium (or Chrome, with
 * --browser chrome), and ffmpeg. The wallz caption also needs the TikTok Sans
 * and Noto Color Emoji fonts. Renders run on the 4090 (Nil, 2026-10-25): see
 * sync-render-kit.sh, which sets that box up.
 */
import { chromium } from "playwright-core";
import { cliRefusal, FLAGS, USAGE } from "./render-flags.mjs";
import {
  mkdirSync,
  writeFileSync,
  appendFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  unlinkSync,
  statSync,
  linkSync,
  rmSync,
} from "node:fs";
import { basename, join, resolve, dirname } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  assertCompleteCapture,
  captureReplayFrames,
} from "./capture-replay-frames.mjs";
import {
  composePawn as composePawnAt,
  FACE_PATHS,
  isFaceFile,
  newComposePage,
  pawnOf,
  spotOf,
} from "./pawn-layers.mjs";
import {
  boardFaces,
  calledScared,
  faceDrawing,
  mouseShocked,
  pawnKey,
  tellsResult,
} from "./pawn-faces.mjs";
import { captureFeedbackPlan } from "./capture-feedback.mjs";
import {
  isLabGame,
  labBodyProblem,
  labFileOf,
  withBotCoats,
} from "./lab-game.mjs";
import { seatsByColor } from "./seat-card-color.mjs";
import {
  CAPTURE_INSIDE,
  CAPTURE_POUNCE,
  CAPTURE_POUNCE_ARROW,
  CAPTURE_POUNCE_SECONDS,
  catcherOnArrow,
  catcherSides,
  layoutOn,
} from "./capture-look.mjs";
import { homedir } from "node:os";
import {
  validateEdl,
  checkEdlAgainstGame,
  DEFAULT_CTA,
  DEFAULT_SECONDS_PER_MOVE,
  fastForwardTag,
  areaOf,
  dailySeatColors,
  dailySeatNames,
  DEFAULT_SLOT_SOUNDS,
  edlSoundUses,
  EDL_LIMITS,
  LINT_KINDS,
  MAX_VIDEO_SECONDS,
  FRAME as DAILY_FRAME,
  REACTIONS,
  BUTTONS_ZONE,
  LOOK,
  STRIP_AREA,
  TEXT_AREA,
  underButtons,
  parsePlyWindow,
  BUILD_OUT_SECONDS,
  seatCats,
  skinsKey,
  SKIN_SEATS,
  REWIND_SOUND,
  insideFrame,
} from "./edl.mjs";
import {
  catchOf,
  firstBlockedStep,
  huntPath,
  huntsFor,
  preyTypeOf,
  raceFromWalks,
  replayDistances,
  savesAt,
  videoWalk,
  videoWalkDots,
  walksOn,
} from "./race-replay.ts";
import {
  OVERLAYS,
  OFF_BOARD,
  PORTRAIT_DRAWS,
  VISUAL_MEME_DIR,
  boxOnScreen,
  offBoardPlace,
  placesOf,
  reactorRole,
  reactorScared,
  NO_REACH,
  COVER_HIDE_SHARE,
  COVER_PLACE,
  overlayPlaces,
  placeName,
  placeOverlay,
  placeNear,
  placeAround,
  besidePlaces,
  standsBeside,
  parsePawn,
  DEATH_CARDS,
  nearFaults,
  tailOf,
  takesPawn,
  READ_BASE_SECONDS,
  READ_WORD_SECONDS,
  TEXT_TIMING,
  overlayWords,
  readingSeconds,
  keepsOffButtons,
} from "./overlays.mjs";
import { boardPawns, pawnCell } from "../../shared/domain/pawns.ts";
import { SCARED_STEPS } from "../../shared/domain/pawn-faces.ts";
import {
  introWalkPlan,
  introWalkSeconds,
  walkDisc,
  walkDrawSeconds,
  walkDrawnPolyline,
  WALK_BOARD_UNITS,
  WALK_DISC_RING,
  WALK_DOT_RADIUS,
  WALK_DOT_RIM_RADIUS,
  WALK_FADE_SECONDS,
  WALK_RIM_COLOR,
} from "../../shared/domain/walk-animation.ts";
import { Grid } from "../../shared/domain/grid.ts";
import {
  wallFromStandardNotation,
  wallToStandardNotation,
} from "../../shared/domain/standard-notation.ts";
import {
  helpRulesFor,
  helpVariantFor,
} from "../../shared/domain/variant-rules.ts";
import {
  MEME_SOUNDS,
  isNarrationClash,
  isVoice,
  leadInOf,
  levelGain,
  memeGainIn,
  SOUND_HITS,
} from "./meme-sounds.mjs";
import {
  CUT_OUT_FEATHER,
  boardToCover,
  boardToPlace,
  clipCoverage,
  clipFrameIndex,
  clipSoundName,
  coverOver,
  cutOutHoles,
  loadClip,
} from "./overlay-clips.mjs";
import {
  MUSIC_TRACKS,
  creditLine,
  creditLines,
  mayPlay,
  musicGain,
} from "./music-tracks.mjs";
import { verifyEncodedVideo } from "./verify-encoded-video.mjs";
import {
  NARRATION_DUCK_DB,
  NARRATION_DUCK_RAMP,
  NARRATION_GAIN_DB,
  NARRATION_PAUSE_SECONDS,
  beatOf,
  innerPauses,
  narrationDucks,
  narrationFaults,
  narrationKey,
  PHONON_VOICES,
  narrationRecord,
  placeNarration,
  shortPause,
} from "./narration.mjs";
import {
  firstNamed,
  introOrder,
  sideWords,
  voicedWalkPlan,
} from "./intro-voice.mjs";
import { shownNames } from "./name-mask.mjs";
import { siteMove } from "./site-move.mjs";
import { askEdge, finishSpot, stampSpot } from "./stamp-spot.mjs";
import {
  cueEnd,
  cutBeforeLoud,
  MASTER_AAC_BITRATE,
  masterFault,
  masterFilters,
  OPENING_SILENCE_SECONDS,
  SILENCE_FLOOR_DBFS,
  SILENCE_SECONDS,
  measureMaster,
  measureSilences,
  memeLoudness,
  mixGraph,
  mixIntegrated,
  runMaster,
  silencesOverRules,
  soundSeconds,
  withDucks,
} from "./mix-loudness.mjs";
import { boardGrid, onSiteWall } from "./board-grid.mjs";
import {
  TOUCH_CELLS,
  cutByEdge,
  depthInto as boxDepth,
  pawnUnderName,
  nameMeetsDots,
} from "./mark-fit.mjs";
import { pageArrows, routeNear } from "./page-arrows.mjs";
import {
  HAND_WAIT,
  PIECE_GAP,
  TURN_GAP,
  arrowSvg,
  catchGlide,
  catchLast,
  outsideFirst,
  cleanPlan,
  everyCell,
  glideSpot,
  grownWall,
  planTurn,
  progressAt,
  ringPoint,
  startBack,
  stepsAt,
  turnSeconds,
} from "./turn.mjs";
import {
  LABEL_CELL,
  LABEL_CORNER,
  boardSteps,
  loadPictures,
  paintBoard,
  pawnStep,
  pawnsOnArrows,
} from "./turn-boards.mjs";
import {
  allocateFrameRanges,
  captionShowsAt,
  frameAt,
  holdAfterClip,
  raceWaitsForFlash,
  restAfterEvents,
  videoTimeline,
} from "./timeline-frames.mjs";
import {
  buildLandingScales,
  CAMERA_SETTLE_SECONDS,
  easeInOut,
  easeOut,
  freezeCamera,
  leadPushCamera,
  REPLAY_PUSH,
  replayCamera,
  replayOrigin,
  zoomWaitAfterLanding,
} from "./camera-beats.mjs";
import {
  HAND_IN,
  HAND_IN_LEAST,
  HAND_OUT,
  HAND_PAWN_SLIVER,
  SITE_WALL_RGB,
  handAt,
  handRoom,
  planHand,
  viewOf,
  wallTerms,
} from "./hand.mjs";
import { fileUrlsIn, isRestShot, partsOf } from "./shoot-workers.mjs";
import {
  pruneCaptureCaches,
  readCaptureCache,
  writeCaptureCache,
} from "./capture-cache.mjs";

/** When the run started, for RESULT.timings. */
const RUN_STARTED = Date.now();
/** Seconds since `from` (a Date.now()), to a tenth, for RESULT.timings. */
const secondsSince = (from) => Number(((Date.now() - from) / 1000).toFixed(1));
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
/** The meme sounds' files, by key (meme-sounds.mjs). */
const MEME_DIR = join(REPO, "assets/meme-sounds");

/* ------------------------------------------------------------------ args -- */

const argv = process.argv.slice(2);
// Unknown words, missing values, --capture and --lint misuse, and --help:
// render-flags.mjs, before any work (no browser, no view).
{
  const refusal = cliRefusal(argv);
  if (refusal) {
    if (refusal.stdout !== undefined) console.log(refusal.stdout);
    else console.error(refusal.stderr);
    process.exit(refusal.code);
  }
}
/** A reader's name must be in FLAGS, or cliRefusal would refuse it. */
const listed = (name) => {
  if (!Object.hasOwn(FLAGS, name)) {
    throw new Error(`the renderer reads --${name}, which FLAGS does not list`);
  }
  return name;
};
const cliArg = (name) => {
  const i = argv.indexOf(`--${listed(name)}`);
  return i === -1 ? undefined : argv[i + 1];
};
const flag = (name) => argv.includes(`--${listed(name)}`);
/**
 * Compose only, and report the list's faults (R1): no image, no MP4. The
 * RESULT line is {lint: {faults, notes, counts, loudness, timeline},
 * timings}. It reads the capture cache (--from-cache), or with --capture
 * (and no --from-cache: cliRefusal) it captures the game live first (one
 * view of the real game), saves the capture to the cache, then lints from
 * it: the daily app's capture-only job (crew.mjs lint --capture, Wall Game
 * PM, 2026-11-17), which counts the view. The Director gets the full lint
 * of a new game before its first render, and nothing is shot.
 * RESULT.captureSaved says whether the capture reached the cache.
 */
const LINT = flag("lint");
/**
 * A draft (R2, Wall Game Director, 2026-10-29: quick tries of timing and
 * story): the same composition, sound and seconds, shot at DRAFT_FPS and
 * DRAFT_SCALE of the frame's size, and not checked frame by frame against
 * its images. RESULT.draft says so; a draft is never a video to post.
 */
const DRAFT = flag("draft");
const DRAFT_FPS = 15;
const DRAFT_SCALE = 0.5;

/**
 * The edit decision list of a daily video (edl.mjs), written by the director
 * and validated by the daily app before Nil sees it.
 *
 * It travels as a FILE, not on a command line, because its caption is
 * untrusted text and a shell must never parse it. It is the only input of a
 * daily render: game, caption, pace, every effect and sound cue, and the
 * ending all come from it. Its sha256, of the bytes as read, goes into the
 * RESULT line, so the app can prove the video plays the EDL it approved.
 */
const EDL_PATH = cliArg("edl");
const EDL_BYTES = EDL_PATH ? readFileSync(resolve(EDL_PATH)) : null;
const EDL = (() => {
  if (!EDL_BYTES) return null;
  let raw;
  try {
    raw = JSON.parse(EDL_BYTES.toString("utf8"));
  } catch (err) {
    console.error(`--edl ${EDL_PATH} is not JSON: ${err.message}`);
    process.exit(2);
  }
  const checked = validateEdl(raw);
  if (!checked.ok) {
    console.error(
      `--edl ${EDL_PATH} is not valid:\n  ${checked.errors.join("\n  ")}`,
    );
    process.exit(2);
  }
  return checked.edl;
})();
const EDL_SHA256 = EDL_BYTES
  ? createHash("sha256").update(EDL_BYTES).digest("hex")
  : null;
/**
 * The narrator's lines (narration.mjs, C103) and the folder of their
 * speech files, which the office box made before the job
 * (narration/narrate.mjs). No tag in the picture says "AI voice" (Nil,
 * 2026-12-20, C105): the posts carry the platforms' AI labels instead.
 */
const NARRATION = EDL?.narration ?? [];
const NARRATION_DIR =
  NARRATION.length > 0 ? (cliArg("narration-dir") ?? null) : null;
const speechFile = (key) => join(NARRATION_DIR ?? "", `${key}.wav`);
const fromEdl = {
  game: EDL?.gameId,
  style: EDL ? "daily" : undefined,
};
const arg = (name, fallback) => cliArg(name) ?? fromEdl[name] ?? fallback;

/**
 * With --log, every progress line goes to that file and stdout carries only
 * the RESULT lines. The dashboard reads this box over ssh, and ssh to the 4090
 * stalls above about 1 KB of output.
 */
const LOG_FILE = cliArg("log") ? resolve(cliArg("log")) : null;
if (LOG_FILE) {
  mkdirSync(dirname(LOG_FILE), { recursive: true });
  const toFile =
    (prefix = "") =>
    (...m) =>
      appendFileSync(LOG_FILE, prefix + m.map(String).join(" ") + "\n");
  console.log = toFile();
  const errorToFile = toFile("ERROR ");
  console.error = (...m) => {
    errorToFile(...m);
    process.stderr.write(String(m[0]).slice(0, 300) + "\n");
  };
  const die = (err) => {
    // The message first: a Bun stack can leave it out (2026-10-30, the
    // v-2026-10-30-5 master fault logged as a bare "Error").
    errorToFile(String(err?.message ?? err));
    if (err?.stack) errorToFile(err.stack);
    process.stderr.write(
      `render failed: ${String(err?.message ?? err).slice(0, 300)}\n`,
    );
    process.exit(1);
  };
  process.on("uncaughtException", die);
  process.on("unhandledRejection", die);
}

const rawGame = arg("game");
if (!rawGame) {
  console.error(USAGE);
  process.exit(2);
}
/** Accepts a full share URL or a bare id, because a person will paste either. */
const GAME_ID = rawGame
  .replace(/[?#].*$/, "")
  .split("/")
  .filter(Boolean)
  .at(-1);

/**
 * The site whose page is captured: the live one, or with --site a build on
 * this computer that is not live yet (a test draft of a new look). That one has
 * no games, so it takes only a lab game, whose replay is a file.
 */
const LIVE_SITE = "https://wallgame.io";
const ORIGIN = arg("site", LIVE_SITE);
if (ORIGIN !== LIVE_SITE && !isLabGame(GAME_ID)) {
  console.error(`--site takes a lab game only, not ${GAME_ID}`);
  process.exit(2);
}

/**
 * The looks a render can take. Board task e8d26610 step 2: Nil picks one after
 * he watches the same game in each.
 *
 *   current  the look shipped since 2026-08: VS screen, name plates, a shake
 *            on the winning capture, a winner card.
 *   daily    the daily Short (Nil, 2026-10-25 and 2026-10-26): a 9:16
 *            frame with the board edge to edge and every text clear of the
 *            apps' bars and buttons (LOOK in edl.mjs), one meme caption, the race counter, the
 *            punch-ins, mouse beats, stamps and meme sounds the director's
 *            EDL places, each side's name ("Bot", "Bro") in its colour over
 *            its cat as its opening walk draws (Nil, 2026-11-05, C56: the
 *            VS banners and the curtain had become repetitive), and one of
 *            our own endings. No plates, no winner card.
 *
 * A daily render takes everything that varies from its EDL (`--edl`), the
 * ending too: Nil, 2026-10-26, the three endings (stage.html describes each)
 * ROTATE for variety, and the daily app picks one per video.
 *
 * `--style current,daily` composes both from ONE capture: the replay page
 * loads once, so a comparison costs the game one view, not one per style.
 */
const STYLES = {
  current: {
    look: "current",
    vsSeconds: 3.8,
    vsSound: "vsStamp",
    secondsPerMove: 0.8,
  },
  daily: {
    look: "wallz",
    vsSeconds: 0,
    vsSound: "vsMeme",
    secondsPerMove: DEFAULT_SECONDS_PER_MOVE,
  },
};
const STYLE_NAMES = String(arg("style", "current"))
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
for (const name of STYLE_NAMES) {
  if (!STYLES[name]) {
    console.error(`--style ${name} is not known. Known: current, daily`);
    process.exit(2);
  }
}
// An explain plays only in the daily look; the current look would drop it
// with no word (Video Reviewer 1, review 75).
const notDaily = STYLE_NAMES.filter((n) => STYLES[n].look !== "wallz");
if (EDL?.events.some((e) => e.kind === "explain") && notDaily.length > 0) {
  console.error(
    `the EDL has an explain, which only the daily look plays; --style ${notDaily.join(",")} would drop it`,
  );
  process.exit(2);
}
if (STYLE_NAMES.includes("daily") && !EDL) {
  console.error("the daily look plays an EDL: give --edl FILE (see edl.mjs)");
  process.exit(2);
}
/*
  Every meme sound the list plays must have its file here, checked before a
  live capture spends a view. The files are gitignored and reach the 4090
  only with the kit sync, and the mix leaves a missing file out (Video
  Reviewer 1, review 38; Wall Game Director, 2026-10-28: a sound missing
  with no error could reach Nil unseen). It runs after the checks that
  need only the list and the flags, so those answer with no kit here.
*/
if (EDL) {
  const missing = edlSoundUses(EDL)
    .map(([where, key]) => [where, join(MEME_DIR, `${key}.mp3`)])
    .filter(([, file]) => !existsSync(file));
  if (missing.length > 0) {
    console.error(
      `--edl ${EDL_PATH} plays meme sounds whose files are not here (sync the render kit):\n  ${missing.map(([where, file]) => `${where}: ${file}`).join("\n  ")}`,
    );
    process.exit(2);
  }
}
for (const [flagName, field] of [
  ["seconds-per-move", "pace"],
  ["music", "music"],
  ["no-music", "music"],
  ["sounds", "vsSound and finishSound"],
]) {
  if (EDL && flag(flagName)) {
    console.error(`--${flagName} does not apply to an EDL; set its ${field}`);
    process.exit(2);
  }
}
/** What the daily look plays: the EDL's, or nothing in a current-only render. */
const CAPTION = EDL?.caption ?? "";
/** The caption's second beat (edl.mjs payoff), or null for one caption. */
const PAYOFF = EDL?.payoff ?? null;
/** The caption's third beat (edl.mjs payoff2), or null. */
const PAYOFF2 = EDL?.payoff2 ?? null;
/** The payoff beats in order, each { ply, text }. */
const PAYOFFS = [PAYOFF, PAYOFF2].filter((p) => p !== null);
/** Every caption the video shows, setup first; empty without a caption. */
const CAPTIONS = CAPTION ? [CAPTION, ...PAYOFFS.map((p) => p.text)] : [];
/** The caption over the position after `boardIndex` plies. */
const captionAt = (boardIndex) =>
  PAYOFFS.findLast((p) => boardIndex > p.ply)?.text ?? CAPTION;
const EVENTS = EDL?.events ?? [];
const eventsAt = (plyIndex) => EVENTS.filter((e) => e.ply === plyIndex);
/** The ending's caption bar (overlays.mjs "bar") on a ply, or undefined. */
const barAt = (plyIndex) =>
  eventsAt(plyIndex).find((e) => e.kind === "overlay" && e.form === "bar");
/**
 * --plies FROM..TO previews only those plies of an EDL, from the capture
 * cache, so the director can look at one moment in seconds. The board, the
 * captions and every effect are as in the full video; the opening (cold
 * open, VS) plays only when the window starts at the video's first ply, and
 * the ending only when it reaches the last. Its RESULT names the window and
 * carries no EDL hash, so the daily app cannot take it for the approved
 * render. Null for a full render.
 */
const PLY_WINDOW = (() => {
  if (!flag("plies")) return null;
  if (!EDL || !flag("from-cache")) {
    console.error(
      "--plies previews an EDL from the capture cache: give --edl and --from-cache",
    );
    process.exit(2);
  }
  const w = parsePlyWindow(cliArg("plies"), EDL.startPly);
  if (!w.ok) {
    console.error(w.error);
    process.exit(2);
  }
  return { from: w.from, to: w.to };
})();
/**
 * The first ply the video plays: the preview's FROM, else the EDL's
 * startPly (edl.mjs); 0 otherwise.
 */
const START_PLY = PLY_WINDOW?.from ?? EDL?.startPly ?? 0;
/** Whether this render plays the video's opening: the cold open and VS. */
const PLAYS_OPENING = START_PLY === (EDL?.startPly ?? 0);
/** The walls the move of this ply places, in notation. */
const wallsOf = (plyIndex) => wallTerms(history[plyIndex]?.notation);
/**
 * The events that play after their move lands, in list order. A freeze, an
 * explain and a lead zoom start before the move; the move loop places them. An overlay
 * takes no time of its own: it rides over the frames after its move lands.
 */
const landingEventsAt = (plyIndex) =>
  eventsAt(plyIndex).filter(
    (e) =>
      e.kind !== "freeze" &&
      e.kind !== "explain" &&
      e.kind !== "flashback" &&
      e.kind !== "overlay" &&
      !(e.kind === "zoom" && e.lead) &&
      !(e.kind === "path" && e.lead),
  );
/**
 * The seconds a hand takes before the move of this ply lands (edl.mjs
 * `wallHand`, hand.mjs): 0 with no hand, or for a move with no wall.
 */
const handOn = (plyIndex) =>
  EDL?.wallHand === true ||
  (typeof EDL?.wallHand === "number" && plyIndex <= EDL.wallHand);
const handSeconds = (plyIndex) =>
  handOn(plyIndex) ? (HAND_IN[wallsOf(plyIndex).length] ?? 0) : 0;
/** The steps of this ply's move: one a pawn it moves, of one or two cells. */
const stepsOf = (plyIndex) =>
  String(history[plyIndex]?.notation ?? "")
    .split(".")
    .filter((t) => /^[A-Z][a-z]\d+$/.test(t)).length;
/**
 * The seconds the move of this ply takes to land, piece by piece (turn.mjs,
 * C111), or its hand: a scene that lands a move leaves the position before
 * it plain for so long.
 */
const leadSeconds = (plyIndex) =>
  EDL
    ? Math.max(
        handSeconds(plyIndex),
        turnSeconds(stepsOf(plyIndex), wallsOf(plyIndex).length),
      )
    : 0;
/** The least of those seconds that still reads. */
const leadLeastSeconds = (plyIndex) =>
  EDL
    ? Math.max(
        handOn(plyIndex) ? (HAND_IN_LEAST[wallsOf(plyIndex).length] ?? 0) : 0,
        turnSeconds(stepsOf(plyIndex), wallsOf(plyIndex).length),
      )
    : 0;
/** The ply's lead zoom (edl.mjs "lead": true), if it has one. */
const leadZoomAt = (plyIndex) =>
  eventsAt(plyIndex).find((e) => e.kind === "zoom" && e.lead);
/** The ply's lead path (edl.mjs path "lead": true), if it has one. */
const leadPathAt = (plyIndex) =>
  eventsAt(plyIndex).find((e) => e.kind === "path" && e.lead);

/**
 * Which browser draws the frames. `chromium` is the one Playwright downloads
 * (`playwright install chromium`), which is all the 4090 render box has;
 * `chrome` is an installed Google Chrome.
 */
const BROWSER = arg("browser", "chromium");
/** `nvenc` encodes on the GPU (the 4090); `x264` on the CPU, anywhere. */
const ENCODER = arg("encoder", "x264");
if (!["chromium", "chrome"].includes(BROWSER)) {
  console.error(`--browser must be chromium or chrome, got ${BROWSER}`);
  process.exit(2);
}
if (!["x264", "nvenc"].includes(ENCODER)) {
  console.error(`--encoder must be x264 or nvenc, got ${ENCODER}`);
  process.exit(2);
}
/**
 * How many Chromium processes take the screenshots (shoot-workers.mjs). The
 * default fits the 4-thread cap of a daily render job (render-4090.mjs).
 */
const WORKERS = Number(arg("workers", "4"));
/**
 * --from-cache reads the game's capture from the capture cache
 * (capture-cache.mjs) and never opens its replay page, so the render adds no
 * view. A daily render without it writes the cache.
 */
const FROM_CACHE = flag("from-cache");
const CACHE_DIR = resolve(
  arg("cache", join(REPO, "tmp/game-video/capture-cache")),
);
/** How many games the cache keeps, newest first. */
const CACHE_KEEP = 30;
if (!/^[A-Za-z0-9_-]+$/.test(GAME_ID)) {
  console.error(`the game id ${GAME_ID} is not letters, digits, _ and -`);
  process.exit(2);
}
/**
 * A lab game (lab-game.mjs): its replay body, read from its file under
 * --lab-dir (default ~/nil/wallgame-lab), or null for a site game. Its
 * capture answers the replay page from this body, and no request that
 * carries its id goes to wallgame.io (openGamePage). A render from the
 * cache reads the body the cache saved and needs no file.
 */
const LAB = (() => {
  if (!isLabGame(GAME_ID) || FROM_CACHE) return null;
  const root = resolve(arg("lab-dir", join(homedir(), "nil/wallgame-lab")));
  const file = labFileOf(root, GAME_ID);
  if (!file) {
    console.error(
      `${GAME_ID} is not a lab id of the form lab-<UTC day>-<nn>, so it has no lab file`,
    );
    process.exit(2);
  }
  let body;
  try {
    body = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    console.error(
      `the lab game ${GAME_ID} has no readable file ${file}: ${err.message}`,
    );
    process.exit(2);
  }
  const problem = labBodyProblem(body, GAME_ID);
  if (problem) {
    console.error(`${file}: ${problem}`);
    process.exit(2);
  }
  return withBotCoats(body);
})();
if (!Number.isInteger(WORKERS) || WORKERS < 1 || WORKERS > 16) {
  console.error(
    `--workers must be a whole number from 1 to 16, got ${arg("workers")}`,
  );
  process.exit(2);
}

/** A flag wins; otherwise each style keeps its own pace. */
const PACE_OVERRIDE = arg("seconds-per-move");
/**
 * How the frame is shaped.
 *
 *   fit    (default) the frame is whatever the content needs. No empty bands.
 *   square forced 1080x1080, which costs the board height - see below.
 *   9x16   the tall canvas with a reserved band at the bottom.
 *
 * 9:16 WAS THE ORIGINAL DEFAULT AND THE REASONING WAS SOUND FOR THE WRONG
 * AUDIENCE. It came from the growth plan's short-form video angle - TikTok and
 * Shorts, where the platform paints captions and buttons over the lower part of
 * every video, so a reserved band earns its place. Nil shares these on X,
 * YouTube, WhatsApp and Discord, where nothing is painted over the frame and a
 * 9:16 video is shown small and letterboxed in a timeline. There the band buys
 * nothing and costs the board its share of the frame. It survives as a flag
 * because the original argument still holds wherever it applies.
 */
const ASPECT = arg("aspect", "fit");
/** Output frame rate. */
const FPS = 30;
/**
 * How long the ending's bar and its ring read before a GG card that would
 * cover the ringed pawn comes in, from the impact (task 99b4d1a1).
 */
const GG_RING_ALONE_SECONDS = 1.5;
/**
 * How far the bar's ring reaches from its pawn's cell centre, in cells
 * (stage.html #cellRing: 6% out of the cell, and its glow): the GG card
 * keeps off that box (task 87da8cb3).
 */
const GG_RING_REACH = 0.62;
/** The soundtrack is always on. Capture shake follows the recorded result. */
const AUDIO = true;
/**
 * A preview's work dir and video have their own name, so it never wipes or
 * overwrites a full render's.
 */
const STEM = PLY_WINDOW ? `${GAME_ID}-preview` : GAME_ID;
/** Absolute, so browser file URLs and ffmpeg inputs resolve the same files. */
const WORK = resolve(arg("work", `tmp/game-video/${STEM}-frames`));

/**
 * The board theme the capture browser uses.
 *
 * THIS MATTERS MORE THAN IT LOOKS. The render browser is logged out, and for a
 * logged-out visitor the theme comes from localStorage and falls back to
 * "default" - so every video before 2026-08-19 shipped the DEFAULT theme while
 * Nil was comparing them against the Crisp theme he actually plays on. The
 * default's blended junctions are the exact muddiness Crisp was written to
 * replace, which is why the pillars looked like neither style to him.
 *
 * The value is JSON-encoded because the app's writeStored does the same
 * (frontend/src/hooks/use-local-storage.ts), and it is set BEFORE the game
 * page loads, so the very first paint is already the right theme.
 */
const BOARD_THEME = arg("board-theme", "crisp");

/** See the note above the board capture: fixed on purpose, to load the page once. */
const CAPTURE_DPR = 3;

/**
 * Music under the game.
 *
 * ON by default, with a RANDOM track, because that is what the product does:
 * frontend/src/lib/music.ts starts its playlist at a random index every game.
 * `--music <name>` pins one - which is what made the four-way comparison
 * possible - and `--no-music` turns it off. An EDL names its music as cues
 * (edl.mjs `music`): the track it opens with, and up to two changes at later
 * plies, with at most two different tracks. `--music` gives one cue, and wins over the EDL's.
 *
 * RIGHTS: music inside our own web app and music inside a video posted to
 * someone else's platform are different uses. A video plays only a track
 * whose license lets it (mayPlay, music-tracks.mjs; the sources are in
 * MUSIC-LICENSES.md): the random pick is among those, and a named track that
 * may not play stops the render. A file given by path has no license record;
 * it is for hand renders, which an EDL cannot ask for.
 */
const SONG_DIR = join(REPO, "frontend/public/audio/songs");

/** A track by file, slug or path; `where` names who asked, for the error. */
const trackFor = (asked, where) => {
  const hit = MUSIC_TRACKS.find(
    (t) => t.file === asked || t.file === `${asked}.mp3` || t.slug === asked,
  );
  if (hit && !mayPlay(hit)) {
    console.error(
      `${where} ${asked} may not play in a video (license ${hit.license}; see scripts/game-video/MUSIC-LICENSES.md)`,
    );
    process.exit(2);
  }
  if (hit) return hit;
  // Any path is allowed too, for a track that is not in the playlist.
  if (existsSync(resolve(asked))) {
    return {
      file: resolve(asked),
      title: asked,
      slug: "custom",
    };
  }
  console.error(
    `${where} ${asked} not found. Known: ${MUSIC_TRACKS.map((t) => `${t.file} (${t.slug})`).join(", ")}`,
  );
  process.exit(2);
};

/**
 * The music cues, in ply order: [{ fromPly, track, file }], or null with
 * --no-music. The first cue's fromPly is the video's startPly.
 */
const MUSIC_CUES = (() => {
  // An EDL's "music": [] is no music, as --no-music is (edl.mjs).
  if (flag("no-music") || EDL?.music?.length === 0) return null;
  const opening = EDL?.startPly ?? 0;
  const asked = cliArg("music");
  const cues = asked
    ? [{ fromPly: opening, track: trackFor(asked, "--music") }]
    : EDL?.music
      ? EDL.music.map((c) => ({
          fromPly: c.fromPly,
          track: trackFor(c.track, "the EDL's music track"),
        }))
      : (() => {
          const playable = MUSIC_TRACKS.filter(mayPlay);
          return [
            {
              fromPly: opening,
              track: playable[Math.floor(Math.random() * playable.length)],
            },
          ];
        })();
  return cues.map((c) => ({
    ...c,
    file: existsSync(c.track.file)
      ? c.track.file
      : join(SONG_DIR, c.track.file),
  }));
})();
/**
 * The cues this render plays: a --plies preview opens on the cue in force at
 * its first ply and drops the cues it never reaches. Set once the game's
 * length is known (playedCues, below).
 */
const playedCues = (startPly, lastPlyIndex) => {
  if (!MUSIC_CUES) return [];
  const opening = MUSIC_CUES.findLast((c) => c.fromPly <= startPly);
  return [
    { ...opening, fromPly: startPly },
    ...MUSIC_CUES.filter(
      (c) => c.fromPly > startPly && c.fromPly <= lastPlyIndex,
    ),
  ];
};

/* ------------------------------------------------------------- the mix -- */

/**
 * The three levels Nil corrects by ear, as flags with measured defaults.
 *
 * Measured in the 2026-08-19 render, taking the pawn click he is happy with as
 * the reference at -29.4 dB mean: the music bed sat 10.4 dB UNDER it, the
 * capture 10.3 dB OVER and the win sting 15.3 dB OVER. That is exactly the
 * three complaints, in the order of severity he gave them.
 *
 * The defaults below move each one to a deliberate offset from that click:
 *   music   0.3 -> 0.9   from 10 dB under the move click to about 7 under
 *   capture 1.0 -> 0.6   a clear accent above a routine move, not a peak
 *   win     1.0 -> 0.2   see measure-mix.mjs: the win is a 2.6s sustained
 *                        sound, so PEAK understates how loud it is heard.
 *                        Set by loudness, not by peak.
 *
 * THREE THINGS EARLIER ATTEMPTS AT THESE GOT WRONG, all caught by measuring
 * the result rather than predicting it. Cutting the stings made everything
 * ELSE louder, because the limiter had been riding on them and stopped pulling
 * the mix down - so the reference click moved too and the offsets are not
 * simple arithmetic. Comparing a 0.95s hit against a 2.6s sound over unequal
 * windows made the win look quieter than the capture when it was not; impact
 * is a PEAK comparison over matched windows. And the first big cut left both
 * stings at or below a routine move click, which cannot be right for the two
 * moments the whole video is built around.
 *
 * They are flags because this is a judgement made by ear and these numbers are
 * a starting point, not an answer. Expect to move them.
 */
/**
 * The output path: the game, and nothing else.
 *
 * The track briefly appeared here so four comparison renders could be told
 * apart. All four were accepted and the pick is random, so nothing downstream
 * needs to know which one a file got. The chosen track is logged to the
 * console instead, where the person who ran the command sees it and no viewer
 * ever does - and it is enough to reproduce the same render with --music.
 */
const OUT = resolve(arg("out", `tmp/game-video/${STEM}.mp4`));
/**
 * One style writes OUT itself. Several styles write one file each next to it,
 * named for the style, so a comparison never overwrites its own outputs.
 */
const outFor = (styleName) =>
  STYLE_NAMES.length === 1
    ? OUT
    : OUT.replace(/(\.mp4)?$/, `-${styleName.replace(":", "-")}.mp4`);

const MUSIC_VOLUME = 0.3;
/**
 * One step further down for the two stings Nil named as too loud on
 * 2026-10-26 (the scared sound and the opening shotgun), on top of the meme
 * target in meme-sounds.mjs: -3 dB, applied to the scared events and the VS
 * overlay's sound.
 */
const STING_STEP = 10 ** (-3 / 20);
const SHAKE_GAIN = 0.6;
const WIN_GAIN = 0.2;
/**
 * Multiplies the site's own pawn and wall levels, keeping their balance.
 * It was 1.6; Nil, 2026-10-26: "the piece slide sound is a bit too loud,
 * gets a bit repetitive". -8 dB from there, measured on eeFSMEmL's clicks
 * and music rebuilt apart: per window the clicks sit 5 to 13 dB under the
 * music bed at normal pace, and each click's loudest 50 ms about level with
 * it (median +2 to +6 dB, -6 dB where the bed is loudest).
 */
const MOVE_GAIN = 1.6 * 10 ** (-8 / 20);
/**
 * Four takes of a move's click, by ply, so no two moves in a row sound the
 * same: a small pitch step (rate, resampled) and gain step on the site's
 * one sample.
 */
const MOVE_CLICK_VARIANTS = [
  { rate: 1, gain: 1 },
  { rate: 1.06, gain: 0.89 },
  { rate: 0.95, gain: 0.94 },
  { rate: 1.03, gain: 0.84 },
];
/**
 * One piece of a turn gets the full click, the other a tap: 10 dB softer,
 * another take, a little higher, so a pair sounds like one gesture (C111,
 * Nil: "the double clack sound cuold also get repetitive and drilling").
 */
const SECOND_TAP = { gain: 10 ** (-10 / 20), rate: 1.18 };
/**
 * The clicks of a fastForward range (edl.mjs) come 3 to 5 a second, so they
 * are one step quieter, -6 dB (Wall Game PM, 2026-10-26).
 */
const FAST_FORWARD_CLICK_STEP = 10 ** (-6 / 20);
/**
 * A walk's tick a step (cueWalkTicks): the pawn click a fifth up, as loud
 * as a pawn click, about 6 dB under the VS hit (Wall Game Director,
 * 2026-10-29: 14 dB quieter, the ticks were near-silence on a phone).
 */
const TICK_RATE = 1.5;
/** The settle click in the last opening walk's hold: 9 dB under a wall. */
const SETTLE_STEP = 10 ** (-9 / 20);

/** Seconds the music takes to arrive, and to leave before the end card. */
const MUSIC_FADE_IN = 1.6;
const MUSIC_FADE_OUT = 2.0;
/**
 * A music cue's change of track: the old one leaves over CUE_FADE_OUT from
 * the cue's ply beat, and the new one arrives over CUE_FADE_IN, short, so the
 * change lands on its moment.
 */
const CUE_FADE_OUT = 1.0;
const CUE_FADE_IN = 0.25;

if (
  PACE_OVERRIDE !== undefined &&
  !(Number.isFinite(Number(PACE_OVERRIDE)) && Number(PACE_OVERRIDE) > 0)
) {
  console.error(
    `--seconds-per-move must be a positive number, got ${arg("seconds-per-move")}`,
  );
  process.exit(2);
}
if (!["fit", "square", "9x16"].includes(ASPECT)) {
  console.error(`--aspect must be "fit", "square" or "9x16", got ${ASPECT}`);
  process.exit(2);
}

/**
 * How long the non-move beats run, in seconds.
 *
 * These are deliberately NOT tied to --seconds-per-move. The pace argument is
 * about how fast the game reads; these three are about how long a human needs
 * to take in a name, register a result and read a URL, which does not change
 * when the game is played back faster.
 */
const FINAL_HOLD_SECONDS = 1.8;
const END_SECONDS = 3.0;
/** How long the shake runs after the winning move, in seconds. */
const SHAKE_SECONDS = 0.6;

/**
 * The daily effects, in seconds. A punch-in goes in over ZOOM_IN, holds for
 * the EDL's holdSeconds and lets go over ZOOM_OUT; its scale comes from the
 * EDL too (edl.mjs). After the effects of a ply, the plain position rests for
 * EFFECT_REST_SECONDS before the next move.
 */
const SCARED_SECONDS = 1.2;
const LAUGH_SECONDS = 1.3;
/**
 * A knock (edl.mjs): its length, and the run-up of its first tap: the
 * knock sound starts this long after the beat, so the cat moves from rest
 * and meets the wall on the first knock (stage.html KNOCK_IN). The wall
 * flashes on each hit for KNOCK_FLASH_SECONDS, from KNOCK_FLASH_IN before it.
 */
const KNOCK_SECONDS = 1.0;
const KNOCK_RUN_UP = 0.07;
const KNOCK_FLASH_IN = 0.03;
const KNOCK_FLASH_SECONDS = 0.15;
const STAMP_SECONDS = 1.0;
/**
 * A stamp lands this long after its move, so the move is seen first (audit
 * item 4); its event lasts STAMP_LAND_AT + stampSeconds: STAMP_SECONDS, or
 * longer when its word needs more to be read fully shown. A trap's word
 * the same, from TRAP_STAMP_AT.
 */
const STAMP_LAND_AT = 0.3;
/**
 * A stamp or trap word is at most this share of the board's width; a longer
 * word shrinks to it (an EDL allows 12 letters, which measure wider than
 * the board at the stamp's size).
 */
const STAMP_MAX_WIDTH = 0.9;
/** How long a replay ending holds the position before the move, at least. */
const REPLAY_STILL_SECONDS = 0.3;
/**
 * Where a ko ending's banner starts on the board, its slant with it (stage.html
 * #koBanner; measured 2026-12-26). A catch that reaches under it moves the
 * banner to the upper half.
 */
const KO_BANNER_TOP = 0.55;
const EFFECT_REST_SECONDS = 0.3;
const ZOOM_IN = 0.12;
const ZOOM_OUT = 0.25;
/**
 * The moment effects (edl.mjs: blunder, brilliant, react, trap, freeze,
 * race), in seconds. The trap's word lands TRAP_STAMP_AT into it; the
 * blunder shakes over its first BLUNDER_SHAKE_SECONDS and flashes over its
 * first BLUNDER_FLASH_SECONDS; a freeze pushes in over FREEZE_PUSH to
 * FREEZE_SCALE before its hold; a race number that changes pops over
 * RACE_TICK_SECONDS, added to the move.
 */
const BLUNDER_SECONDS = 1.2;
const BLUNDER_SHAKE_SECONDS = 0.5;
const BLUNDER_FLASH_SECONDS = 0.3;
const BRILLIANT_SECONDS = 1.3;
const REACT_SECONDS = 1.2;
/** How long each mark on a cell plays (paintCellFx), by its kind. */
const FX_SECONDS = {
  blunder: BLUNDER_SECONDS,
  brilliant: BRILLIANT_SECONDS,
  react: REACT_SECONDS,
};
const TRAP_SECONDS = 1.6;
/**
 * A path event (edl.mjs "path"): each walk draws itself from the hunter in
 * walkDrawSeconds (shared/domain/walk-animation.ts, which the game board
 * reads too), with a tick a step, so the steps can be counted by ear (Wall
 * Game Director, 2026-10-29); with `compare` the walk before the move then
 * holds for PATH_BEFORE_SECONDS and fades as the walk after it draws; the
 * last walk holds for the event's holdSeconds and fades in
 * WALK_FADE_SECONDS.
 */
const PATH_BEFORE_SECONDS = 0.45;
/**
 * An explain (edl.mjs "explain"), in seconds: the old walk draws
 * (walkDrawSeconds) and rests EXPLAIN_BEFORE_REST_SECONDS before the move; the
 * move lands and its walls and pawns glow for EXPLAIN_LAND_SECONDS; the new
 * walk draws over the old one, a ghost at EXPLAIN_GHOST alpha, and holds
 * EXPLAIN_AFTER_HOLD_SECONDS (or until an overlay at "walk" closes, if
 * later), the last WALK_FADE_SECONDS of it a fade.
 * A change of steps under EXPLAIN_MIN_CHANGE has little to show
 * (explain-flat).
 */
const EXPLAIN_BEFORE_REST_SECONDS = 0.7;
const EXPLAIN_LAND_SECONDS = 0.8;
const EXPLAIN_AFTER_HOLD_SECONDS = 1.2;
const EXPLAIN_GHOST = 0.35;
const EXPLAIN_MIN_CHANGE = 2;
/**
 * A callback explain (edl.mjs "explain" with `callback`), in seconds: the
 * move lands and the counter ticks (CALLBACK_LAND_SECONDS); the old wall
 * fades out (CALLBACK_FADE_SECONDS); the walk without it draws and rests
 * EXPLAIN_BEFORE_REST_SECONDS, or, a walk of 1 step drawing no line, the
 * board without the wall holds CALLBACK_GONE_SECONDS; the wall fades back
 * in, glowing; the real walk draws and holds as an explain's new walk.
 */
/**
 * A plant (edl.mjs "plant"): its wall glows as the move lands, for its
 * `holdSeconds` or PLANT_SECONDS, and the glow fades over the last
 * PLANT_FADE_SECONDS.
 */
const PLANT_SECONDS = 0.8;
const PLANT_FADE_SECONDS = 0.25;
const plantSeconds = (ev) => ev.holdSeconds ?? PLANT_SECONDS;
const CALLBACK_LAND_SECONDS = 0.6;
/**
 * A flashback (edl.mjs "flashback", Nil's C39): the move lands for its
 * `holdSeconds`, or FLASHBACK_LAND_SECONDS; the rewind plays back over
 * FLASHBACK_REWIND_SECONDS; the past shows the position before the old move
 * FLASHBACK_PAST_BEFORE_SECONDS, then its walls land and hold to
 * FLASHBACK_PAST_SECONDS; the forward plays over FLASHBACK_FORWARD_SECONDS;
 * then the wall glows now, as a plant's (PLANT_SECONDS). The strip moves to
 * the old move's value over EVAL_MOVE_SECONDS, as it does at a landing.
 */
const FLASHBACK_LAND_SECONDS = 0.6;
const FLASHBACK_REWIND_SECONDS = 1.0;
const FLASHBACK_PAST_BEFORE_SECONDS = 0.3;
const FLASHBACK_PAST_SECONDS = 1.4;
const FLASHBACK_FORWARD_SECONDS = 0.7;
/**
 * The puzzle ending (edl.mjs puzzle): after the ending, "<< REWIND" plays
 * the board back to the puzzle's position over FLASHBACK_REWIND_SECONDS,
 * and the position holds PUZZLE_HOLD_SECONDS, or longer when its words
 * need it (Wall Game Director, 2026-11-22: "about 3 s").
 * A side whose hunter is PUZZLE_MIN_STEPS steps or fewer from its target
 * catches in one turn: no puzzle (puzzle-one-turn).
 */
const PUZZLE_HOLD_SECONDS = 3.0;
const PUZZLE_MIN_STEPS = 2;
/**
 * The evaluation strip (edl.mjs evalStrip), over the call to action: it
 * moves to a move's value over
 * EVAL_MOVE_SECONDS from its landing (Wall Game Director, 2026-10-31: a
 * swing reads as motion), and a marked move's swing flashes for
 * EVAL_FLASH_SECONDS.
 */
const EVAL_MOVE_SECONDS = 0.3;
const EVAL_FLASH_SECONDS = 0.6;
const CALLBACK_FADE_SECONDS = 0.3;
const CALLBACK_GONE_SECONDS = 1.0;
/**
 * The opening walks (edl.mjs introPaths) play as introWalkPlan times them
 * (shared/domain/walk-animation.ts, the game board's opening too). The
 * last one fades over the end of its hold, not after it: with the fade
 * after it, 0.65 s of silence came before the first move (vets of
 * 2026-10-29). The settle click sounds SETTLE_AT seconds into that hold,
 * which leaves about 0.35 s of silence on each side of it (the Director's
 * target: no gap over 0.4 s from the VS hit to the first move).
 */
const SETTLE_AT = 0.45;
const TRAP_STAMP_AT = 0.55;
const FREEZE_PUSH = 0.25;
const FREEZE_SCALE = 1.6;
/**
 * A lead zoom pushes in over LEAD_PUSH on the position before its move;
 * its still is LEAD_STILL_AT after the move lands, the pawn just landed.
 */
const LEAD_PUSH = 0.35;
const LEAD_STILL_AT = 0.2;
const RACE_TICK_SECONDS = 0.3;
const RACE_FLASH_SECONDS = 0.8;
// The capture picture: capture-look.mjs (Nil, 2026-12-07, C96: keep it).
/**
 * The cold open (edl.mjs coldOpenPly): the key position for COLD_OPEN_SECONDS,
 * the camera pushing in to COLD_OPEN_SCALE at most. The loop tail: the last
 * LOOP_SECONDS fade from a white flash into the video's own first frame, so
 * a feed that loops the video cuts to the frame it just showed.
 */
const COLD_OPEN_SECONDS = 1.0;
const COLD_OPEN_SCALE = 1.35;
const LOOP_SECONDS = 0.5;
/**
 * The whole mix fades out over the video's last END_FADE_SECONDS, so a
 * sound the end cuts does not stop at full level (Wall Game Director,
 * 2026-10-29: VX's trombone stopped at -16 dBFS, then the loop's seam
 * jumped to the quiet whoosh). A finish sound cut by more than
 * FINISH_CUT_SECONDS is a lint warning (finish-cut).
 */
const END_FADE_SECONDS = 0.3;
const FINISH_CUT_SECONDS = 1;
/**
 * Two meme sounds (an event's, a clip's own, the VS or the finish sound)
 * whose loud parts start less than SOUNDS_APART_SECONDS apart are heard as
 * one noise: a lint warning (sounds-together). Wall Game Director,
 * 2026-10-31: on -8 v2 the lint let letsgo-1 on the ending bar start with
 * the finish sound, at 42.57 s. A sound's loud part starts at its first
 * sample within SOUND_BODY_DB of its own peak. A sound that starts under
 * the quiet end of another is not a fault: -9 v3's trombone-1 starts under
 * the end of airhorn-1, and the Director passed it (2026-10-31).
 */
const SOUNDS_APART_SECONDS = 0.5;
const SOUND_BODY_DB = -20;
/**
 * The music under the daily ending: it fades to this share of its level as
 * the ending starts and holds there to the end, instead of to silence
 * (audit item 6: every daily mix was below -40 dB for 1.5-1.8 s before its
 * end, which on a phone sounds like the video stopped).
 */
const MUSIC_BED = 0.35;
/**
 * The list's faults that a render finds before its shoot pass (R1, Wall
 * Game Director, 2026-10-29): no sound at all for more than SILENCE_SECONDS,
 * and a still board held STILL_BEFORE_ENDING_SECONDS or more right before
 * the ending (a still, silent board after the climax, 2026-10-29). A sound
 * is heard from its first to its last sample above SOUND_FLOOR_DB, at its
 * gain. Both only warn (edl.mjs LINT_KINDS). The silence rules
 * (SILENCE_SECONDS, OPENING_SILENCE_SECONDS) are mix-loudness.mjs's: this
 * check is a forecast before the mix, and the render's `silence` measure
 * of its final track is the one the vet judges. From the VS sound to the
 * first move the limit is OPENING_SILENCE_SECONDS (the T5b rule), only when
 * the daily opening plays: a video without it (the current look, or a
 * --plies window without the opening) has only the SILENCE_SECONDS rule, so a
 * silent cold open alone does not trip it (Video Reviewer 1, review 64).
 */
const STILL_BEFORE_ENDING_SECONDS = 0.5;
const SOUND_FLOOR_DB = -50;
/**
 * How far a shake may scale the composition: it must not, so this only
 * absorbs float noise in the matrix read. See the winning shake below.
 */
const SCALE_TOLERANCE = 0.001;
/** How long a wallz video holds its last position when nobody won. */
const DRAW_HOLD_SECONDS = 1.3;
/**
 * How deep, in cells, the ending's bar may touch the capture picture on the
 * ending's frames (endingTouch). Nothing else may touch anything.
 */
const ENDING_TOUCH_CELLS = 0.1;
/**
 * A stamp that slams in from less than this times its size looks flat: the
 * lint notes it (stamp-flat). placeStamp caps the slam so that it covers
 * nothing.
 */
const STAMP_FLAT_POP = 1.15;
/**
 * A race flash for a change under this many steps tells nothing new: the
 * lint warns (race-small; Wall Game Director, 2026-10-29: the guide says
 * to leave a change of 1 or 2 out, and a vet failed one).
 */
const RACE_MIN_CHANGE = 3;
/**
 * A stamp with less room than this to slam shrinks, down to
 * STAMP_MIN_SHRINK of its size, until it has it (Wall Game Director,
 * 2026-10-29).
 */
const STAMP_TARGET_POP = 1.5;
const STAMP_MIN_SHRINK = 0.85;
/** How many plies before and after a flat stamp the lint looks for a better one. */
const STAMP_NEARBY_PLIES = 3;

/* ------------------------------------------------------------- geometry -- */

/**
 * Sizes per aspect, in output pixels.
 *
 * VERTICAL IS THE DEFAULT because the audience for this is short-form video,
 * where 9:16 is the native shape. A square board in a 9:16 frame leaves a band
 * above and below, and those bands are not waste - they are exactly where the
 * two player plates go, which is also where the product itself puts them.
 *
 * The block is pushed up by a reserved band at the bottom rather than centred
 * in the whole frame, so the board clears the caption and buttons that TikTok
 * and Shorts paint over the bottom of every video.
 */
/**
 * The frame is 1080 wide and the board takes nearly all of it; everything else
 * about the shape is DERIVED, not chosen.
 *
 * The VS screen and the end card are sized as fractions of the frame height so
 * they scale with whatever shape the content produces, instead of being tuned
 * for one canvas and breaking on the next.
 */
const FRAME_WIDTH = 1080;
const FRAME_PAD = 20;
const GAP = 26;
const BRAND_GAP = 24;

const frameVars = (height, boardPx, chromePx) => ({
  "--board": `${boardPx}px`,
  "--gap": `${GAP}px`,
  "--avatar": `${Math.round(boardPx * 0.092)}px`,
  "--plate-pad": `${Math.round(boardPx * 0.021)}px ${Math.round(boardPx * 0.027)}px`,
  "--plate-name": `${Math.round(boardPx * 0.05)}px`,
  "--plate-tag": `${Math.round(boardPx * 0.024)}px`,
  "--chrome": `${chromePx}px`,
  "--brand-bottom": `${FRAME_PAD}px`,
  "--brand-size": `${Math.round(height * 0.019)}px`,
  "--beam-h": `${Math.round(height * 0.219)}px`,
  "--beam-top": `${Math.round(height * 0.218)}px`,
  "--beam-bottom": `${Math.round(height * 0.526)}px`,
  "--portrait": `${Math.round(height * 0.156)}px`,
  "--name-size": `${Math.round(height * 0.0437)}px`,
  "--sub-size": `${Math.round(height * 0.0156)}px`,
  "--vs-size": `${Math.round(height * 0.156)}px`,
  "--end-kicker": `${Math.round(height * 0.0208)}px`,
  "--end-avatar": `${Math.round(height * 0.156)}px`,
  "--end-name": `${Math.round(height * 0.05)}px`,
  "--end-how": `${Math.round(height * 0.0219)}px`,
  "--end-cta": `${Math.round(height * 0.0396)}px`,
  "--end-cta2": `${Math.round(height * 0.0177)}px`,
});

/* ---------------------------------------------------------------- ffmpeg -- */

/**
 * Find an ffmpeg. The box this was written on had none, so a scratch copy under
 * tmp/ is accepted as a fallback; the intended install is a real one on PATH.
 */
const findFfmpeg = () => {
  const override = arg("ffmpeg");
  if (override) return override;
  const scratch = join(
    REPO,
    "tmp/f89e649f-video/enc/node_modules/ffmpeg-static/ffmpeg",
  );
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return "ffmpeg";
  } catch {
    if (existsSync(scratch)) return scratch;
    console.error(
      "ffmpeg not found. Install it (apt install ffmpeg) or pass --ffmpeg <path>.",
    );
    process.exit(3);
  }
};
const FFMPEG = findFfmpeg();
const ff = (args) =>
  execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });

/**
 * The site's own clicks (frontend/public/audio): their hit is not at their
 * first sample. wall.wav is quiet for 44 ms and peaks at 97 ms, pawn.wav
 * rises from 8 ms and peaks at 118 ms, and the board shows a move on one
 * frame: cued on that frame, the click was heard about 0.05-0.1 s after
 * the move (Nil, 2026-11-01, C41: "the move sounds sound a bit out of sync
 * at the beginning", where moves are 0.5 s apart and nothing else plays).
 * cue starts such a file earlier by its body's onset, so the body lands on
 * the cue's time.
 */
const AUDIO_DIR = join(REPO, "frontend/public/audio");
const SITE_CLICKS = new Set(
  ["wall.wav", "pawn.wav"].map((f) => join(AUDIO_DIR, f)),
);
const bodyOnsetOf = new Map();
/**
 * The seconds from a sound file's start to its body: its first sample
 * within SOUND_BODY_DB of its own peak (the lint's "loud part"), at rate 1.
 * @param {string} file
 * @returns {number}
 */
const bodyOnsetSeconds = (file) => {
  if (!bodyOnsetOf.has(file)) {
    const raw = ff([
      "-i",
      file,
      "-ac",
      "1",
      "-ar",
      "48000",
      "-f",
      "s16le",
      "pipe:1",
    ]);
    const x = new Int16Array(Uint8Array.from(raw).buffer);
    let peak = 0;
    for (const v of x) peak = Math.max(peak, Math.abs(v));
    const body = peak * 10 ** (SOUND_BODY_DB / 20);
    const i = x.findIndex((v) => Math.abs(v) >= body);
    bodyOnsetOf.set(file, Math.max(0, i) / 48000);
  }
  return bodyOnsetOf.get(file);
};

/* ------------------------------------------------------------ game facts -- */

const log = (...m) => console.log("[video]", ...m);

/**
 * `act`, and once more after a timeout: the 4090 pauses this whole job while
 * other work has priority, and a browser step's clock runs on in the pause
 * (2026-12-26: paused for 8 minutes, a page load failed 4 s after it went on;
 * a screenshot and the browser's start the same way).
 */
const onceMore = async (what, act) => {
  try {
    return await act();
  } catch (err) {
    if (err.name !== "TimeoutError") throw err;
    log(`${what} took too long, once more`);
    return act();
  }
};

log(`game ${GAME_ID} from ${ORIGIN}`);
log(`board theme: ${BOARD_THEME}`);
log(
  MUSIC_CUES
    ? `music: ${MUSIC_CUES.map((c) => `${c.track.title} from ply ${c.fromPly} (${(20 * Math.log10(musicGain(c.track))).toFixed(1)} dB to one level)`).join(", then ")}${cliArg("music") || EDL?.music ? "" : " (picked at random)"}`
    : "music: off",
);
/* ------------------------------------------------------- capture, part 1 -- */

mkdirSync(WORK, { recursive: true });
for (const f of readdirSync(WORK))
  rmSync(join(WORK, f), { recursive: true, force: true });
mkdirSync(dirname(OUT), { recursive: true });

/*
  Chromium's own sandbox stays on (board task b2a19d62, Wall Game PM,
  2026-11-06): the capture opens a public page. Playwright turns the
  sandbox off unless chromiumSandbox is true; the 4090's WSL runs it
  (checked 2026-11-06: no Chromium process there had the sandbox off).
*/
const launchBrowser = () =>
  onceMore("the browser's start", () =>
    chromium.launch({
      ...(BROWSER === "chrome" ? { channel: "chrome" } : {}),
      chromiumSandbox: true,
    }),
  );
const browser = await launchBrowser();

/**
 * Load images into a page and wait until they are decoded, so a screenshot
 * never catches one still loading: the stage sets an image's src and does
 * not wait for it. Runs in the page; the images stay referenced there.
 */
const preloadImages = async (urls) => {
  const images = urls.map((url) => {
    const img = new Image();
    img.src = url;
    return img;
  });
  window.__preloaded = [...(window.__preloaded ?? []), ...images];
  await Promise.all(images.map((img) => img.decode()));
};

/**
 * The daily look's seat colours (dailySeatColors in edl.mjs), by each seat's
 * bot flag (configType). Only a daily (EDL) render forces colours; a hand
 * render keeps the players' own (Wall Game PM, 2026-10-26).
 */
const SEAT_COLORS = (body) => {
  /*
    A missing configType reads as "not a bot", which would show an AI game
    as human vs human with no error, so it stops the render like a missing
    pawnColor does (exit 4 in the daily path).
  */
  const bot = (id) => {
    const configType = body.matchStatus?.players?.find(
      (p) => p.playerId === id,
    )?.configType;
    if (typeof configType !== "string") {
      throw new Error(
        `the replay response has no configType for player ${id}; the site changed where the bot flag comes from`,
      );
    }
    return configType === "bot";
  };
  try {
    return dailySeatColors({ 1: bot(1), 2: bot(2) });
  } catch (err) {
    throw new Error(`game ${GAME_ID}: ${err.message}`);
  }
};
/** The game's players by their forced colour: { red, blue }. */
const SEATS_BY_COLOR = (body) => {
  const colors = SEAT_COLORS(body);
  const of = (color) =>
    body.matchStatus.players.find((p) => colors[p.playerId] === color);
  return { red: of("red"), blue: of("blue") };
};
/** What a forced colour must sample as on the page, to prove the page used it. */
const COLOR_CHECK = {
  red: ([r, g, b]) => r > g + 40 && r > b + 40,
  blue: ([r, g, b]) => b > r + 40 && b > g + 40,
};

/**
 * Installs window.__boardGrid(cells) in the replay page: the board grid, the
 * one element with exactly `cells` .aspect-square children (board.tsx draws
 * each cell as one; a cell can hold smaller ones, never a whole board), or
 * null. Not found through an arrow overlay inside it: the page draws no
 * arrow after a walls-only move, so the walls, the board box and the cell
 * map went missing there (2026-10-26).
 */
const installBoardGrid = () => {
  window.__boardGrid = (cells) => {
    const parents = new Set(
      [...document.querySelectorAll(".aspect-square")].map(
        (el) => el.parentElement,
      ),
    );
    const grids = [...parents].filter(
      (p) =>
        p && p.querySelectorAll(":scope > .aspect-square").length === cells,
    );
    return grids.length === 1 ? grids[0] : null;
  };
};

/**
 * A viewport big enough that the board renders large in CSS pixels, times a
 * device scale factor, so the clipped board comfortably exceeds the 1010px it
 * is drawn at. Capturing smaller and scaling up is what makes a board video
 * look soft.
 */
/**
 * Open the replay page with the theme already set.
 *
 * The origin is loaded first purely so localStorage can be written for it; the
 * game page is then loaded fresh and reads the theme on its first paint. Doing
 * it the other way round captures one theme and switches mid-video.
 */
const openGamePage = async (dpr) => {
  const page = await browser.newPage({
    viewport: { width: 1500, height: 1250 },
    deviceScaleFactor: dpr,
    // A service worker answers requests where no route sees them, so a lab
    // capture has none: every request with the lab id meets labGuard.
    ...(LAB && { serviceWorkers: "block" }),
  });
  await page.addInitScript(installBoardGrid);
  await page.emulateMedia({ reducedMotion: "reduce" });
  /*
    Nothing from another host (b2a19d62, Video Reviewer 1's N1): not an
    off-site pawn the page might still draw, and not the site's analytics
    tag (Google Tag Manager, its one other host on 2026-11-06), which draws
    nothing.
  */
  await page.route(
    (url) => url.origin !== new URL(ORIGIN).origin,
    (route) => route.abort(),
  );
  // The page leaves a pawn calm when its face does not come.
  await page.route(isFaceFile, (route) => route.abort());

  /*
    Read the page's OWN replay request rather than making a second one. That
    endpoint increments the game's view count on every call, so an extra fetch
    is an extra write to production analytics for no new information.
  */
  const replayUrl = new RegExp(`/api/games/${GAME_ID}(\\?|$)`);
  /*
    A LAB GAME NEVER REACHES THE SITE (Wall Game PM, 2026-12-06: "production
    never sees a lab id"). Every request whose URL carries its id is
    answered here: the page's own address (/game/<id>) with the site's
    home page, which the app's router then reads as that game's page; its
    replay request with the lab file (below); every other request that
    carries the id, in its URL or its body, is blocked; and EVERY websocket
    closes on this side, with or without the id in its URL, because a
    replay page needs none and a socket's messages are not read here (Video
    Reviewer 1, review 201 N1). The page's static files carry no id and
    load from the site as for every render. The render counts the requests
    with the id that it did not answer, and stops on any.
  */
  const lab = { answered: 0, blocked: 0, sockets: 0, seen: 0, missed: [] };
  /** The lab-id requests a route of this capture answered or blocked. */
  const labHandled = new WeakSet();
  if (LAB) {
    /** Whether a request carries the id: in its URL, or in its body. */
    const carriesId = (req) =>
      req.url().includes(GAME_ID) || (req.postData() ?? "").includes(GAME_ID);
    page.on("request", (req) => {
      if (!carriesId(req)) return;
      lab.seen += 1;
      // A route runs before this event's handlers see the request settle;
      // a request still unhandled when it ends went out.
      req
        .response()
        .catch(() => null)
        .finally(() => {
          if (!labHandled.has(req)) lab.missed.push(req.url());
        });
    });
    // Every request passes here, as the body is known only per request; a
    // request without the id falls back to the routes before this one.
    await page.route(
      () => true,
      async (route) => {
        const req = route.request();
        if (!carriesId(req)) {
          await route.fallback();
          return;
        }
        labHandled.add(req);
        if (req.isNavigationRequest()) {
          lab.answered += 1;
          // The site's home page: the same app, with no id in the request.
          await route.fulfill({
            response: await route.fetch({ url: `${ORIGIN}/` }),
          });
          return;
        }
        lab.blocked += 1;
        await route.abort();
      },
    );
    await page.routeWebSocket(
      () => true,
      (ws) => {
        // Never connectToServer: the socket stays on this side, and closes.
        lab.sockets += 1;
        ws.close();
      },
    );
  }
  let replay = null;
  /*
    RED VS BLUE IN THE DAILY LOOK (Nil, 2026-10-26: the players' own
    colours were too alike; a hand render keeps them). The replay page has
    no viewer colour setting - it colours each seat from the pawnColor in the
    game record - so in a daily render the capture browser sets that field in
    the page's own response, before the page reads it: one seat red and the
    other blue (SEAT_COLORS). The page then colours pawns, walls and cards through
    its own resolver; no pixel is recoloured. Every render passes the
    response through here to count it: each request is one view.
  */
  let colorError = null;
  let replayRequests = 0;
  await page.route(replayUrl, async (route) => {
    replayRequests += 1;
    // A lab game's replay is its file: the request never goes out.
    if (LAB) {
      lab.answered += 1;
      labHandled.add(route.request());
    }
    const res = LAB ? null : await route.fetch();
    const fulfil = (json) =>
      res
        ? route.fulfill({ response: res, json })
        : route.fulfill({ status: 200, json });
    let body;
    try {
      body = LAB ? structuredClone(LAB) : await res.json();
    } catch {
      // A non-JSON body here is a server error; the null check below reports it.
      await route.fulfill({ response: res });
      return;
    }
    replay ??= structuredClone(body);
    if (!EDL) {
      await fulfil(body);
      return;
    }
    try {
      const colors = SEAT_COLORS(body);
      const cats = seatCats(SEATS_BY_COLOR(body), EDL);
      for (const p of body.matchStatus?.players ?? []) {
        /*
          Only this one field is touched, and only when it is where the page
          reads it: if a site change moved it, the render stops here rather
          than ship the players' own colours in a red vs blue video.
        */
        if (typeof p.appearance?.pawnColor !== "string") {
          throw new Error(
            `the replay response has no appearance.pawnColor for player ${p.playerId}; the site changed where seat colours come from`,
          );
        }
        p.appearance.pawnColor = colors[p.playerId];
        /*
          This seat's cat (edl.mjs seatCats; Nil, 2026-12-07, C96), the same
          way. A seat with the plain cat has no field, so nothing
          here can show that the site moved it: the cats that the board then
          draws are checked instead (after the capture).
        */
        const cat = cats[colors[p.playerId]];
        if (cat === "default") delete p.appearance.botCoat;
        else p.appearance.botCoat = cat;
      }
    } catch (err) {
      colorError = err;
    }
    await fulfil(body);
  });

  const open = (url, waitUntil) =>
    onceMore(url, () => page.goto(url, { waitUntil, timeout: 90000 }));
  await open(ORIGIN, "domcontentloaded");
  await page.evaluate((theme) => {
    localStorage.setItem("wall-game-board-theme", JSON.stringify(theme));
  }, BOARD_THEME);
  await open(`${ORIGIN}/game/${GAME_ID}`, "networkidle");
  await page.waitForTimeout(2500);

  const stored = await page.evaluate(() =>
    localStorage.getItem("wall-game-board-theme"),
  );
  if (stored !== JSON.stringify(BOARD_THEME)) {
    log(`WARNING: board theme did not stick - localStorage holds ${stored}`);
  }
  if (colorError) {
    console.error(String(colorError.message));
    await browser.close();
    process.exit(4);
  }
  if (!replay || replay.kind !== "replay") {
    console.error(
      `no replay data for ${GAME_ID}. The page answered ` +
        `${replay ? `kind "${replay.kind}"` : "nothing"} - check the id exists and the game is finished.`,
    );
    await browser.close();
    process.exit(4);
  }
  /*
    Each request to the replay endpoint adds a view, and the page could fetch
    again (a refetch on focus or remount), so the count is measured.
  */
  log(
    `replay requests: ${replayRequests} (${LAB ? "answered from the lab file: no view" : "each one adds a view to this game's count"})`,
  );
  if (replayRequests !== 1) {
    log(`WARNING: expected one replay request, saw ${replayRequests}`);
  }
  if (LAB) {
    log(
      `lab game ${GAME_ID}: ${lab.seen} requests carried its id; ${lab.answered} answered here (the page, the replay), ${lab.blocked} blocked; ${lab.sockets} sockets (all of them) closed here; ${lab.missed.length} went to ${ORIGIN}`,
    );
    if (lab.missed.length > 0) {
      console.error(
        `the lab game's id went to ${ORIGIN}: ${lab.missed.join(", ")}`,
      );
      await browser.close();
      process.exit(4);
    }
  }
  return { page, replay, replayRequests: () => replayRequests };
};

/**
 * The replay data comes from the page's OWN request, intercepted.
 *
 * Fetching it separately would be a second `views + 1` for the same render.
 * The page has to load anyway, and it asks for exactly this JSON, so the
 * renderer reads that response instead of asking again. See openGamePage.
 */
/**
 * What changes the captured pixels. A cache serves a render only with the
 * same inputs (capture-cache.mjs).
 */
const CAPTURE_INPUTS = {
  gameId: GAME_ID,
  seatColors: Boolean(EDL),
  greyStartWalls: STYLE_NAMES.includes("daily"),
  boardTheme: BOARD_THEME,
  browser: BROWSER,
  captureDpr: CAPTURE_DPR,
  // The site's yellow glow on the last placed wall is off at capture: a
  // plain new wall has no mark, and a trap's or an explain's walls take the
  // stage's own look (paintTrap; Nil, 2026-10-30, C27: "B is the best look.
  // all others have weird gaps").
  siteWallGlow: false,
  // A draft of a site that is not live must never serve a real render.
  ...(ORIGIN === LIVE_SITE ? {} : { site: ORIGIN }),
  // The list's cats (edl.mjs skins, C96): absent with none, so one capture
  // serves every list with none.
  skins: EDL ? skinsKey(EDL) : undefined,
};
const GAME_CACHE = join(CACHE_DIR, GAME_ID);
/** The cached capture with --from-cache; null when the page is captured live. */
let cached = null;
/** Whether the game's capture is in the cache now: read from it, or saved. */
let captureSaved = false;
if (FROM_CACHE) {
  try {
    cached = readCaptureCache(GAME_CACHE, CAPTURE_INPUTS);
  } catch (err) {
    console.error(String(err.message));
    await browser.close();
    process.exit(4);
  }
  log(
    `capture from the cache (taken ${cached.capturedAt}): the replay page is not opened, so no view`,
  );
}
const {
  page: gamePage,
  replay,
  replayRequests,
} = cached
  ? { page: null, replay: cached.replay, replayRequests: () => 0 }
  : await openGamePage(CAPTURE_DPR);
let game = gamePage;

const history = replay.state?.history ?? [];
if (history.length === 0) {
  console.error(`game ${GAME_ID} has no moves to show`);
  await browser.close();
  process.exit(4);
}
if (PLY_WINDOW && PLY_WINDOW.to >= history.length) {
  console.error(
    `--plies ends at ply ${PLY_WINDOW.to}, after the last ply ${history.length - 1}`,
  );
  await browser.close();
  process.exit(2);
}
/** The board's cells: the replay page draws one .aspect-square for each. */
const CELL_COUNT =
  replay.state.config.boardWidth * replay.state.config.boardHeight;
/** The board after the last ply this render plays: the game's end, or TO's. */
const LAST_BOARD = PLY_WINDOW ? PLY_WINDOW.to + 1 : history.length;

const apiPlayers = replay.matchStatus.players;
/**
 * The seats' own names that no daily frame carries (name-mask.mjs): the
 * human seats', and in a lab game the bots' too, whose names name the
 * engine (Wall Game Director, 2026-12-06: no engine or model name on any
 * frame of a lab game).
 */
const HUMAN_NAMES = apiPlayers
  .filter((p) => p.configType !== "bot" || isLabGame(GAME_ID))
  .map((p) => p.displayName ?? "")
  .filter((n) => n.trim() !== "");
const nameOf = (playerId) =>
  apiPlayers.find((p) => p.playerId === playerId)?.displayName ??
  `Player ${playerId}`;
/**
 * A seat as the render's log names it: a bot by its name, a human seat
 * only as "Player 1" or "Player 2" (Video Reviewer 1, review 134 N1: logs
 * get quoted into reports and asks; Nil, 2026-11-01: "no names").
 */
const logName = (playerId) =>
  apiPlayers.find((p) => p.playerId === playerId)?.configType === "bot"
    ? nameOf(playerId)
    : `Player ${playerId}`;

/**
 * The outcome, taken from the recorded result rather than matched by name.
 *
 * `state.result.winner` is a PlayerId. An earlier version looked the winner up
 * by DISPLAY NAME and preferred player 1 on a tie, so two seats sharing a name
 * - two guests can be assigned the same animal - would have credited the wrong
 * player. An id cannot collide.
 */
const outcome = (() => {
  const r = replay.state?.result;
  if (!r || r.winner == null) return null;
  return { winnerId: r.winner, reason: r.reason };
})();
/**
 * The word an ending stamps, from the game record (Nil, 2026-10-26: a
 * Classic game ended under "CAUGHT", and in Classic nobody is caught).
 *
 * The final position says what the winning move did: in Classic a cat that
 * stands on its own home reached it, "HOME"; in every other variant two
 * pawns of different players on one cell are a catch, "CAUGHT". A game won
 * any other way (time, resignation, survival) stamps no word.
 */
const FINISH_WORD = (() => {
  if (outcome?.reason !== "capture") return null;
  const live = replay.state.pawns;
  const same = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1];
  if (live?.kind === "classic") {
    const w = live.pawns[outcome.winnerId];
    return same(w?.cat, w?.home) ? "HOME" : null;
  }
  const cells =
    live?.kind === "survival"
      ? [
          { player: "cat", cell: live.cat },
          { player: "mouse", cell: live.mouse },
        ]
      : live?.pawns
        ? Object.entries(live.pawns).flatMap(([player, pawns]) =>
            Object.values(pawns).map((cell) => ({ player, cell })),
          )
        : [];
  const caught = cells.some((a) =>
    cells.some((b) => a.player !== b.player && same(a.cell, b.cell)),
  );
  return caught ? "CAUGHT" : null;
})();
const capturePlan = captureFeedbackPlan({
  isFinalPly: true,
  resultReason: outcome?.reason,
});
const CAPTURE_SHAKE = capturePlan.stageShakeCount === 1;

/** The ends a move makes, so the gg ending cracks out of its cell. */
const ENDS_BY_MOVE = ["capture", "goal"];
const REASON_WORDS = {
  capture: "by capture",
  resignation: "by resignation",
  timeout: "on time",
  goal: "by reaching the goal",
  forfeit: "by forfeit",
};

log(
  `${history.length} plies, ${logName(1)} vs ${logName(2)}` +
    (outcome
      ? `, winner ${logName(outcome.winnerId)} (${outcome.reason})`
      : ""),
);

/**
 * The two player cards, with the render recipe the app already resolved:
 * the src of its pawn, whose file name holds the colour. Read, never
 * recomputed - see the header.
 */
const cards = cached
  ? cached.cards
  : await game.evaluate((origin) => {
      const out = [];
      for (const img of document.querySelectorAll('img[src*="/pawns/"]')) {
        const avatar = img.parentElement;
        if (!avatar?.className.includes("rounded-full")) continue;
        const card = avatar.parentElement?.parentElement;
        const rect = avatar.getBoundingClientRect();
        out.push({
          y: Math.round(rect.y),
          cardText: (card?.textContent ?? "").trim(),
          src: new URL(img.getAttribute("src"), origin).href,
        });
      }
      return out.sort((a, b) => a.y - b.y);
    }, ORIGIN);

if (cards.length !== 2) {
  console.error(
    `expected 2 player cards on the replay page, found ${cards.length}`,
  );
  await browser.close();
  process.exit(5);
}

/**
 * Which card belongs to which player id.
 *
 * The card truncates a long name ("Guest Bi.."), so it cannot be compared
 * whole. Match on the visible prefix instead, and fall back to the page's own
 * ordering - the replay page draws player 1 at the bottom - if the prefix is
 * ambiguous.
 */
const attribute = () => {
  /*
    Prefer the SEAT COLOUR, in a daily render only: the capture forced one
    colour per seat (SEAT_COLORS), so the card with the red pawn is the red
    seat's. Two copies of one bot (a lab game) share a look and a name, and
    only this tells their cards apart.
  */
  const byColor = EDL
    ? seatsByColor(
        cards.map((card) => ({ color: pawnOf(card.src, ORIGIN)?.color })),
        SEAT_COLORS(replay),
      )
    : null;
  if (byColor) return byColor;

  /*
    Then the visible name. The card truncates a long one ("Guest Bi.."), so it
    is compared as a prefix rather than whole.
  */
  const prefixOf = (text) =>
    (text.match(/^(.*?)(?:\.\.)?\d{3,4}/)?.[1] ?? "").trim();
  const byPrefix = cards.map((c) => {
    const prefix = prefixOf(c.cardText);
    const hits = apiPlayers.filter(
      (p) => prefix.length >= 3 && p.displayName.startsWith(prefix),
    );
    return hits.length === 1 ? hits[0].playerId : null;
  });
  if (byPrefix[0] && byPrefix[1] && byPrefix[0] !== byPrefix[1]) {
    return { top: byPrefix[0], bottom: byPrefix[1] };
  }

  /*
    Last resort: the page's own order, which today puts player 1 at the bottom.
    This is a fact about the current layout, not about the record, so it is
    said out loud rather than assumed silently.
  */
  log(
    "WARNING: could not identify the seats from seat colours or names; falling back to the page's current order (player 1 at the bottom). If the plates look swapped, this is why.",
  );
  return { top: 2, bottom: 1 };
};

const seats = attribute();
log(`seats: top = ${logName(seats.top)}, bottom = ${logName(seats.bottom)}`);

const cardFor = (playerId) => cards[seats.top === playerId ? 0 : 1];

/* ------------------------------------------------- portraits, at full size */

/** The pawn is an SVG, so any size is sharp. */
const PORTRAIT_PX = 300;
const portraits = {};
const accents = {};

/**
 * Compose the pawn at `src` into a PORTRAIT_PX PNG at `file`, on `page`, as
 * the site draws it or as `redraw` draws it (pawn-faces.mjs).
 */
const composePawn = (page, src, file, redraw = null) =>
  onceMore(`the pawn picture ${basename(file)}`, () =>
    composePawnAt(page, src, file, {
      origin: ORIGIN,
      size: PORTRAIT_PX,
      redraw,
    }),
  );
const portraitPageOptions = {
  viewport: { width: PORTRAIT_PX, height: PORTRAIT_PX },
  deviceScaleFactor: 2,
};

if (cached) {
  Object.assign(portraits, cached.portraits);
  Object.assign(accents, cached.accents);
} else {
  const portraitPage = await newComposePage(browser, portraitPageOptions);
  for (const playerId of [1, 2]) {
    const file = join(WORK, `portrait-p${playerId}.png`);
    await composePawn(portraitPage, cardFor(playerId).src, file);
    portraits[playerId] = file;

    /**
     * The player's colour, sampled from the pawn the product just painted.
     *
     * There is no hex to read on this page: the desktop card carries the colour
     * only as a css filter on the pawn image, and the hex map is used by the
     * compact card alone. Rather than keep a second copy of the colour table
     * here, or mount a mobile breakpoint to go fishing for it, the colour is
     * taken from the pixels - which is the colour a viewer actually sees, and
     * stays correct if the palette or the filters ever change.
     */
    accents[playerId] = await portraitPage.evaluate(async (size) => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const imgs = [...document.querySelectorAll("img")];
      await Promise.all(
        imgs.map((i) =>
          i.complete ? null : new Promise((r) => (i.onload = r)),
        ),
      );
      for (const img of imgs) {
        ctx.filter =
          img.style.filter && img.style.filter !== "none"
            ? img.style.filter
            : "none";
        ctx.drawImage(img, 0, 0, size, size);
      }
      const { data } = ctx.getImageData(0, 0, size, size);
      // Bucket the strongly coloured pixels by hue; the biggest bucket wins.
      const buckets = new Map();
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
        if (a < 200) continue;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        if (max < 60 || (max - min) / max < 0.35) continue; // grey, white or black
        let hue = 0;
        if (max === r) hue = ((g - b) / (max - min)) * 60;
        else if (max === g) hue = ((b - r) / (max - min)) * 60 + 120;
        else hue = ((r - g) / (max - min)) * 60 + 240;
        const key = Math.round(((hue + 360) % 360) / 15);
        const acc = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
        acc.n += 1;
        acc.r += r;
        acc.g += g;
        acc.b += b;
        buckets.set(key, acc);
      }
      if (buckets.size === 0) return null;
      const best = [...buckets.values()].sort((x, y) => y.n - x.n)[0];
      return [
        Math.round(best.r / best.n),
        Math.round(best.g / best.n),
        Math.round(best.b / best.n),
      ];
    }, PORTRAIT_PX);

    if (!accents[playerId]) {
      log(
        `could not sample a colour for ${logName(playerId)}; falling back to neutral`,
      );
      accents[playerId] = [148, 163, 184];
    }
  }
  await portraitPage.close();
}
log(
  `portraits captured; colours ${[1, 2]
    .map((id) => `${logName(id)}=rgb(${accents[id].join(",")})`)
    .join(", ")}`,
);

/**
 * Guard against the failure this replaced: an accent probe that returned the
 * SAME neutral for both players and reported nothing wrong. Two players whose
 * sampled colours are indistinguishable means the sampler is broken, not that
 * the game was played in one colour - the product does not allow that.
 */
{
  const [a, b] = [accents[1], accents[2]];
  const distance =
    Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  if (distance < 40) {
    log(
      `WARNING: the two players sampled to near-identical colours (distance ${distance}). The VS screen will read as one colour; check the portrait art.`,
    );
  }
}

/*
  The page must have used the forced colours (SEAT_COLORS): each portrait is
  coloured by the page's own resolver, so its sampled accent shows whether it
  did. A site that ignored or renamed the colour would otherwise give a video
  whose "AI" word is red over pawns of another colour.
*/
for (const [playerId, color] of Object.entries(
  EDL ? SEAT_COLORS(replay) : {},
)) {
  if (!COLOR_CHECK[color](accents[playerId])) {
    throw new Error(
      `${logName(Number(playerId))} should show ${color} but sampled rgb(${accents[playerId].join(",")}); the page did not use the forced seat colour`,
    );
  }
}

/* ---------------------------------------------------- capture, the board -- */

/**
 * Work out the frame from the content, instead of choosing a canvas and
 * letting the composition float in it.
 *
 * The plate height is not ours to predict - it follows the avatar, the font
 * and the padding - so it is MEASURED in the real stage rather than guessed at
 * with a pixel budget, which is the trap CLAUDE.md rule 1 describes. Everything
 * else follows from it.
 */
const resolveFrame = async () => {
  const probe = await browser.newPage({
    viewport: { width: FRAME_WIDTH, height: 2400 },
    deviceScaleFactor: 1,
  });
  await probe.goto(`file://${join(HERE, "stage.html")}`, { waitUntil: "load" });
  const trialBoard = FRAME_WIDTH - FRAME_PAD * 2;
  await probe.evaluate(
    (vars) => {
      for (const [k, v] of Object.entries(vars)) {
        document.documentElement.style.setProperty(k, v);
      }
    },
    frameVars(1920, trialBoard, 0),
  );
  const furniture = await probe.evaluate(() => {
    document.getElementById("play").classList.remove("hidden");
    document.getElementById("brand").classList.remove("hidden");
    for (const id of ["pNameT", "pNameB"])
      document.getElementById(id).textContent = "Player Name";
    for (const id of ["pTagT", "pTagB"])
      document.getElementById(id).textContent = "player";
    const h = (sel) =>
      document.querySelector(sel).getBoundingClientRect().height;
    return {
      plateTop: h("#play .plate.top"),
      plateBottom: h("#play .plate.bottom"),
      brand: h("#brand"),
    };
  });
  await probe.close();

  /*
    The branding line is absolutely positioned, so it does not push the column
    down by itself - the column has to RESERVE its space or the two overlap,
    which is exactly what the first content-fitted frame did. That reserved
    strip is the same number passed to the stage as --chrome.
  */
  const brandZone = BRAND_GAP + furniture.brand + FRAME_PAD;
  const stack =
    FRAME_PAD * 2 +
    furniture.plateTop +
    GAP * 2 +
    furniture.plateBottom +
    brandZone;

  /** H.264 wants even dimensions. */
  const even = (n) => Math.round(n / 2) * 2;

  if (ASPECT === "9x16") {
    return {
      width: FRAME_WIDTH,
      height: 1920,
      boardPx: trialBoard,
      chromePx: 150,
    };
  }
  if (ASPECT === "square") {
    const boardPx = even(FRAME_WIDTH - stack);
    return {
      width: FRAME_WIDTH,
      height: FRAME_WIDTH,
      boardPx,
      chromePx: brandZone,
    };
  }
  // fit: the board keeps the full width and the frame takes whatever height
  // the content needs. If that lands close to square, snap to it exactly.
  const natural = stack + trialBoard;
  if (Math.abs(natural - FRAME_WIDTH) <= 90) {
    return {
      width: FRAME_WIDTH,
      height: FRAME_WIDTH,
      boardPx: even(FRAME_WIDTH - stack),
      chromePx: brandZone,
    };
  }
  return {
    width: FRAME_WIDTH,
    height: even(natural),
    boardPx: trialBoard,
    chromePx: brandZone,
  };
};

const FRAME = await resolveFrame();
const LAYOUT = {
  width: FRAME.width,
  height: FRAME.height,
  vars: frameVars(FRAME.height, FRAME.boardPx, FRAME.chromePx),
};
log(
  `frame ${LAYOUT.width}x${LAYOUT.height} (--aspect ${ASPECT}), board ${FRAME.boardPx}px ` +
    `= ${Math.round((FRAME.boardPx / LAYOUT.height) * 100)}% of the frame height`,
);

/** The board grid's box (installBoardGrid), or null. */
const measureBoard = (page) =>
  page.evaluate((cells) => {
    const grid = window.__boardGrid(cells);
    if (!grid) return null;
    const r = grid.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, CELL_COUNT);

let boardBox = cached ? cached.boardBox : await measureBoard(game);
if (!boardBox) {
  console.error("could not find the board on the replay page");
  await browser.close();
  process.exit(5);
}

/**
 * Capture the board at whatever resolution it needs, not a fixed one.
 *
 * The replay page does not draw every board at the same size: an 8x8 came out
 * 505 css px wide and a 7x7 animal-cycle only 438, and at a fixed device scale
 * of 2 that second one arrived as 876 device pixels to fill a 1040px slot - a
 * 19% upscale, plainly soft when magnified. The board is the whole subject of
 * the video, so the scale factor follows the measurement instead of a
 * hardcoded 2, with a little headroom so a downscale is always what happens.
 */
/*
  The capture scale is FIXED, not adaptive, and that is a deliberate trade.
  Adapting it meant measuring the board on one page load and then loading the
  page AGAIN at a higher scale - a second `views + 1` on production for every
  render. A single scale of 3 covers every board this page draws (the smallest
  measured was a 7x7 at 422 css px, giving 1266 device px for a 1040px slot),
  so every board is still captured above its slot size and downscaled, never
  stretched.
*/
const boardSlotPx = parseInt(LAYOUT.vars["--board"], 10);
const capturedPx = Math.round(boardBox.width * CAPTURE_DPR);
if (capturedPx < boardSlotPx) {
  log(
    `WARNING: board captured at ${capturedPx}px for a ${boardSlotPx}px slot - it will be upscaled and look soft. Raise CAPTURE_DPR.`,
  );
}

/** A little air around the grid, so walls on the rim are not shaved off. */
const PAD = Math.round(boardBox.width * 0.02);
const clip = {
  x: Math.round(boardBox.x) - PAD,
  y: Math.round(boardBox.y) - PAD,
  width: Math.round(boardBox.width) + PAD * 2,
  height: Math.round(boardBox.height) + PAD * 2,
};
log(
  `board clip ${clip.width}x${clip.height} css px at dpr ${CAPTURE_DPR} = ` +
    `${Math.round(clip.width * CAPTURE_DPR)}px captured for a ${boardSlotPx}px slot`,
);

/*
  The walls that were on the board at the start are a muted grey (audit
  item 7): with Red vs Blue the only story, a third colour is noise. The
  site paints them START_WALL itself since a63de775 (frontend board.tsx,
  NEUTRAL_WALL_COLOR, on wallgame.io 2026-10-31) - a wall's background, a
  pillar's fill - so the capture keeps them as they are; before, it
  repainted the site's brown #92400e. Each start wall paints at least one
  part of the board that grey, so a capture stops when fewer parts are grey
  than the game has start walls: the site changed them again (VR1 review
  109 N1: it passed on any one grey part).
*/
const START_WALL = "#64748b";
/** START_WALL as the stage's lit walls take a colour (paintTrap's lighter). */
const START_WALL_RGB = "rgb(100,116,139)";
/** The setup's walls, as notation terms (">b3", "^g4"). */
const START_WALL_TERMS = new Set(
  replay.state.initialState.walls.map((w) =>
    wallToStandardNotation(w, replay.state.config.boardHeight),
  ),
);
/** On the board, count the parts painted START_WALL. */
const countStartWallPaint = () =>
  game.evaluate(
    ([c, grey]) => {
      const d = document.createElement("div");
      d.style.color = grey;
      document.body.append(d);
      const greyRgb = getComputedStyle(d).color;
      d.remove();
      let parts = 0;
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect();
        const x = r.x + r.width / 2;
        const y = r.y + r.height / 2;
        if (x < c.x || x > c.x + c.width || y < c.y || y > c.y + c.height)
          continue;
        const cs = getComputedStyle(el);
        if ([cs.backgroundColor, cs.fill].includes(greyRgb)) parts += 1;
      }
      return parts;
    },
    [clip, START_WALL],
  );
/*
  Since a63de775 (on wallgame.io 2026-10-31) the site draws each player's
  shortest walk on the start position (board.tsx renderWalks). The video
  draws its own (edl.mjs introPaths), so the capture hides the site's in
  every style, as the captures before it had none. The site's walk layer
  is the svg marked data-walk-layer (task eb909720: the site plays the
  video's opening walks, from shared/domain/walk-animation.ts, and keeps
  the empty layer on the start position once they have faded); before
  that, the only svg on the board whose circles had the dark rim #0b0f1c.
*/
const SITE_WALK_DOTS =
  'svg[data-walk-layer], svg:has(> g > circle[stroke="#0b0f1c"])';
if (!cached) {
  await game.addStyleTag({
    content: `${SITE_WALK_DOTS} { display: none !important; }`,
  });
}
/**
 * At the start position: the site's walk dots are on the page and none
 * shows. A variant with a hunt draws them, so none found there stops the
 * capture: the site changed how it draws them.
 */
const checkWalkDotsHidden = async () => {
  const dots = await game.evaluate(
    (sel) =>
      [...document.querySelectorAll(sel)].map(
        (el) => getComputedStyle(el).display,
      ),
    SITE_WALK_DOTS,
  );
  if (huntsFor(replay.state.config.variant).length > 0 && dots.length === 0) {
    throw new Error(
      `the start position shows no site walk dots (${SITE_WALK_DOTS}): the site changed how it draws them`,
    );
  }
  const shown = dots.filter((d) => d !== "none").length;
  if (shown > 0) {
    throw new Error(
      `${shown} of the site's ${dots.length} walk dot layers still show at the start position`,
    );
  }
};
// A cached capture was taken with them (CAPTURE_INPUTS.greyStartWalls).
if (!cached && STYLE_NAMES.includes("daily")) {
  // Every position shows the start walls: no move removes one.
  const startWalls = replay.state.initialState.walls.length;
  const grey = await countStartWallPaint();
  if (grey < startWalls) {
    throw new Error(
      `the game has ${startWalls} start walls, but only ${grey} board parts are ${START_WALL}: the site changed how it paints them`,
    );
  }
  log(`start walls: ${startWalls}, ${grey} board parts ${START_WALL}`);
  // The site's glow on the last placed wall (board.tsx, a box-shadow in
  // --wall-highlight-glow) is off (CAPTURE_INPUTS.siteWallGlow). If the
  // site renames the variable, the old one is no longer set: the render
  // stops rather than capture the glow.
  const glow = () =>
    game.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--wall-highlight-glow")
        .trim(),
    );
  const siteGlow = await glow();
  if (siteGlow === "") {
    throw new Error(
      "the page sets no --wall-highlight-glow: the site changed how it marks the last wall",
    );
  }
  await game.addStyleTag({
    content: "* { --wall-highlight-glow: transparent !important; }",
  });
  if ((await glow()) !== "transparent") {
    throw new Error(
      `the site's last-wall glow did not turn off: --wall-highlight-glow is still ${await glow()}`,
    );
  }
  log(`the site's last-wall glow: off (was ${siteGlow})`);
}

/**
 * The page's top-left and bottom-right cells, in css px: the board map
 * (GRID, board-grid.mjs) is built from where the page drew them.
 */
const cellRects = cached
  ? cached.cellRects
  : await game.evaluate((count) => {
      const grid = window.__boardGrid(count);
      const cells = grid
        ? [...grid.querySelectorAll(":scope > .aspect-square")]
        : [];
      const rect = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      };
      return {
        count: cells.length,
        first: cells[0] ? rect(cells[0]) : null,
        last: cells.length ? rect(cells[cells.length - 1]) : null,
      };
    }, CELL_COUNT);
{
  const { boardWidth, boardHeight } = replay.state.config;
  if (cellRects.count !== CELL_COUNT) {
    throw new Error(
      `the replay page drew ${cellRects.count} cells for a ${boardWidth}x${boardHeight} board: the site changed how it draws them`,
    );
  }
}

const moveButtons = cached
  ? null
  : game.locator("button[aria-pressed]:visible");
if (moveButtons && (await moveButtons.count()) !== history.length) {
  throw new Error(
    `replay exposes ${await moveButtons.count()} move buttons for ${history.length} recorded plies`,
  );
}
const jumpStart = cached
  ? null
  : game.getByRole("button", { name: "Jump to beginning" });
/**
 * Where the page drew each pawn at each captured position, as centres in the
 * board image (0..1), keyed by board index (0 = the start). Read off the
 * page's own pawn images at capture time, so the mouse beats can put their
 * bubble where it covers no other pawn without a second copy of the rules.
 */
const pawnSpots = new Map(cached?.pawnSpots);
/**
 * Where the page drew each wall at each captured position: the centre and
 * direction of every placed wall (board.tsx gives only those z-index 10),
 * in the board image (0..1), keyed by board index. A highlight must lie on
 * one of them (litWallLine).
 */
const wallSpots = new Map(cached?.wallSpots);
/**
 * The art of each pawn the page drew in the start position:
 * [{type, color, src}]. Read off the board, as the cards are, never rebuilt
 * from the record:
 * a reactor that shows a seat's prey composes it from here (REACTOR_ART).
 * Null when a capture kept none.
 */
let pawnArt = cached ? (cached.pawnArt ?? null) : null;
/** Up to here: the browser, the replay page and the game record. */
const LOAD_SECONDS = secondsSince(RUN_STARTED);
const captureStarted = Date.now();
const captureResult = cached
  ? cached.capture
  : await captureReplayFrames({
      moveCount: history.length,
      selectInitial: async () => {
        await jumpStart.click();
        await game.waitForFunction(() => {
          const button = document.querySelector(
            'button[aria-label="Jump to beginning"]',
          );
          return button?.disabled === true;
        });
        await checkWalkDotsHidden();
      },
      selectPly: async (ply) => {
        const button = moveButtons.nth(ply);
        await button.click();
        await game.waitForFunction(
          ([index, count]) => {
            const buttons = [
              ...document.querySelectorAll("button[aria-pressed]"),
            ].filter((button) => button.getClientRects().length > 0);
            if (buttons[index]?.getAttribute("aria-pressed") !== "true")
              return false;
            return (
              buttons.every(
                (candidate, i) =>
                  i === index ||
                  candidate.getAttribute("aria-pressed") !== "true",
              ) && buttons.length === count
            );
          },
          [ply, history.length],
        );
        await game.evaluate(
          () =>
            new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            ),
        );
      },
      readCommittedPly: async () => {
        if (await jumpStart.isDisabled()) return -1;
        const pressed = [];
        for (let i = 0; i < history.length; i += 1) {
          if (
            (await moveButtons.nth(i).getAttribute("aria-pressed")) === "true"
          )
            pressed.push(i);
        }
        return pressed.length === 1 ? pressed[0] : Number.NaN;
      },
      capture: async (expectedPly) => {
        // A page asks for a face first and leaves the pawn calm when it does not
        // come (openGamePage blocks them): no picture before that.
        await game
          .waitForFunction(
            (faces) =>
              ![...document.querySelectorAll('img[src*="/pawns/"]')].some(
                (img) => faces.includes(new URL(img.src).pathname),
              ),
            FACE_PATHS,
          )
          .catch((err) => {
            throw new Error(
              `ply ${expectedPly}: the page still asks for a pawn's face, which the capture blocks, and does not show the calm pawn: see what the site does when a face does not load`,
              { cause: err },
            );
          });
        const file = join(
          WORK,
          `board-${String(expectedPly + 1).padStart(4, "0")}.png`,
        );
        await onceMore(basename(file), () =>
          game.screenshot({ path: file, clip }),
        );
        if (expectedPly === -1) {
          const srcs = await game.evaluate((c) => {
            const found = [];
            for (const img of document.querySelectorAll(
              'img[src*="/pawns/"]',
            )) {
              const r = img.getBoundingClientRect();
              const x = r.x + r.width / 2;
              const y = r.y + r.height / 2;
              const inside =
                x > c.x && x < c.x + c.width && y > c.y && y < c.y + c.height;
              if (inside && r.width < c.width / 4) found.push(img.src);
            }
            return found;
          }, clip);
          pawnArt = srcs.flatMap((src) => {
            const pawn = pawnOf(src, ORIGIN);
            return pawn ? [{ ...pawn, src }] : [];
          });
        }
        const drawnSpots = await game.evaluate((c) => {
          const spots = [];
          for (const img of document.querySelectorAll('img[src*="/pawns/"]')) {
            const r = img.getBoundingClientRect();
            const x = r.x + r.width / 2;
            const y = r.y + r.height / 2;
            const inside =
              x > c.x && x < c.x + c.width && y > c.y && y < c.y + c.height;
            // A pawn on the board is about a cell; the seat cards are bigger.
            if (inside && r.width < c.width / 4) {
              spots.push({
                src: img.src,
                x: (x - c.x) / c.width,
                y: (y - c.y) / c.height,
                w: r.width / c.width,
                h: r.height / c.height,
              });
            }
          }
          return spots;
        }, clip);
        pawnSpots.set(
          expectedPly + 1,
          drawnSpots.map(({ src, ...spot }) => {
            const pawn = pawnOf(src, ORIGIN);
            return pawn
              ? { ...spot, type: pawn.type, color: pawn.color }
              : spot;
          }),
        );
        wallSpots.set(
          expectedPly + 1,
          await game.evaluate(
            ({ c, cells }) => {
              const grid = window.__boardGrid(cells);
              // No grid is a page we cannot read, never a board with no walls.
              if (!grid) return null;
              const walls = [];
              for (const el of grid.children) {
                const cs = getComputedStyle(el);
                if (cs.position !== "absolute" || cs.zIndex !== "10") continue;
                const r = el.getBoundingClientRect();
                walls.push({
                  vertical: r.height > r.width,
                  x: (r.x + r.width / 2 - c.x) / c.width,
                  y: (r.y + r.height / 2 - c.y) / c.height,
                });
              }
              return walls;
            },
            { c: clip, cells: CELL_COUNT },
          ),
        );
        if (!wallSpots.get(expectedPly + 1)) {
          throw new Error(
            `could not find the board grid after ply ${expectedPly}: the site changed how it draws the board`,
          );
        }
        return file;
      },
    });
assertCompleteCapture(captureResult);
const CAPTURE_SECONDS = secondsSince(captureStarted);
const boardFrames = captureResult.records.map((record) => record.file);
writeFileSync(
  join(WORK, "capture-manifest.json"),
  JSON.stringify(
    captureResult.records.map((record) => ({
      expectedPly: record.expectedPly,
      notation:
        record.expectedPly < 0 ? null : history[record.expectedPly]?.notation,
      sha256: record.sha256,
    })),
    null,
    2,
  ),
);
if (cached) {
  log(`${boardFrames.length} board positions from the cache`);
} else {
  log(`${boardFrames.length} board positions captured`);
  await game.close();
  /*
    A daily render saves its capture, so later renders of this game (a
    preview, a proof) need no view. A failed save must not fail the video:
    it is only reported.
  */
  if (EDL) {
    try {
      writeCaptureCache(GAME_CACHE, {
        inputs: CAPTURE_INPUTS,
        capturedAt: new Date().toISOString(),
        replay,
        cards,
        accents,
        portraits,
        boardBox,
        cellRects,
        capture: captureResult,
        pawnSpots,
        wallSpots,
        pawnArt,
      });
      captureSaved = true;
      log(`capture saved to the cache: ${GAME_CACHE}`);
      const pruned = pruneCaptureCaches(CACHE_DIR, CACHE_KEEP);
      if (pruned.length > 0) log(`cache: removed ${pruned.join(", ")}`);
    } catch (err) {
      log(
        `WARNING: could not save the capture cache: ${String(err.message ?? err).slice(0, 200)}`,
      );
    }
  }
}

const fileUrl = (p) => `file://${resolve(p)}`;

/**
 * The art of each reactor overlay of the EDL, by its role (overlays.mjs
 * reactorRole), and of each redraw (its `pawn`, composed as a prey is):
 * a "hunter" shows the seat's card (its cat); a "prey" shows
 * the seat's one hunted pawn (race-replay.ts preyTypeOf), composed from the
 * board's own art for it (pawnArt): the pawn of that type in the seat
 * card's colour. {url}, or {stop}: why it cannot, which stops
 * the lint and the render (reactor-pawn) so the director picks another beat
 * (Wall Game PM, 2026-10-29: never a cat as the prey), or {recapture}: the
 * capture is older than the pawn art, which a live capture mends
 * (reactor-capture).
 * @type {Map<object, { url: string } | { stop: string } | { recapture: string }>}
 */
/**
 * The board's own art (pawnArt) for `player`'s pawn of `type`: every pawn of
 * that type in the start position in the colour of the player's card. One,
 * unless the variant gives a seat two of a type.
 */
const seatPawnArt = (player, type) => {
  const color = pawnOf(cardFor(player).src, ORIGIN)?.color;
  return (pawnArt ?? []).filter((a) => a.type === type && a.color === color);
};
const REACTOR_ART = new Map();
if (EDL) {
  const colourOf = SEAT_COLORS(replay);
  const playerOf = (seat) => (colourOf[1] === seat ? 1 : 2);
  /** @type {Map<string, { url: string } | { stop: string } | { recapture: string }>} */
  const prey = new Map();
  let page = null;
  const preyArt = async (player, seat, type, scared = false) => {
    if (!pawnArt) {
      return {
        recapture: `this game's capture was made before the board's pawn art was kept, so it has no ${type} to show: the render must capture the game live (one view; direct marks the list so)`,
      };
    }
    const hits = seatPawnArt(player, type);
    if (hits.length !== 1) {
      return {
        stop: `the start position shows ${hits.length} ${type} pawns in ${seat}'s colour, not one`,
      };
    }
    page ??= await newComposePage(browser, portraitPageOptions);
    const file = join(
      WORK,
      `prey-p${player}-${type}${scared ? "-scared" : ""}.png`,
    );
    await composePawn(
      page,
      hits[0].src,
      file,
      faceDrawing(hits[0], scared ? "scared" : undefined),
    );
    return { url: fileUrl(file) };
  };
  for (const ev of EDL.events) {
    if (ev.kind !== "overlay") continue;
    /*
      A redraw shows the pawn that emotes it (overlays.mjs `pawn`): the
      board's own art for that seat's piece, as a reactor's prey.
    */
    /*
      The pointing pawns show the standoff's two pieces: the seat's hunter
      and the piece it hunts, each in its board art.
    */
    if (OVERLAYS[ev.asset].redraw === "pointing") {
      const player = playerOf(ev.seat);
      const hunt = huntsFor(replay.state.config.variant).find(
        (h) => h.hunter.player === player && h.target.player !== player,
      );
      if (!hunt) {
        REACTOR_ART.set(ev, {
          stop: `the ${ev.asset} on ply ${ev.ply}: ${ev.seat} hunts no piece of the other side in ${replay.state.config.variant}`,
        });
        continue;
      }
      const other = colourOf[hunt.target.player];
      const pair = [
        [player, ev.seat, hunt.hunter.type],
        [hunt.target.player, other, hunt.target.type],
      ];
      const arts = [];
      for (const [p, seat, type] of pair) {
        const key = `${p}:${type}`;
        if (!prey.has(key)) prey.set(key, await preyArt(p, seat, type));
        arts.push(prey.get(key));
      }
      const bad = arts.find((a) => !("url" in a));
      REACTOR_ART.set(
        ev,
        !bad
          ? { url: arts[0].url, url2: arts[1].url, player2: hunt.target.player }
          : "stop" in bad
            ? { stop: `the ${ev.asset} on ply ${ev.ply}: ${bad.stop}` }
            : bad,
      );
      continue;
    }
    if (OVERLAYS[ev.asset].draw === "redraw") {
      const pawn = parsePawn(ev.pawn);
      const player = playerOf(pawn.seat);
      const key = `${player}:${pawn.piece}`;
      if (!prey.has(key))
        prey.set(key, await preyArt(player, pawn.seat, pawn.piece));
      const art = prey.get(key);
      REACTOR_ART.set(
        ev,
        "stop" in art
          ? { stop: `the ${ev.asset} on ply ${ev.ply}: ${art.stop}` }
          : art,
      );
      continue;
    }
    if (OVERLAYS[ev.asset].draw !== "reactor") continue;
    const player = playerOf(ev.seat);
    if (reactorRole(OVERLAYS[ev.asset]) === "hunter") {
      REACTOR_ART.set(ev, { url: fileUrl(portraits[player]) });
      continue;
    }
    const kind = preyTypeOf(replay.state.config.variant, player);
    if ("reason" in kind) {
      REACTOR_ART.set(ev, {
        stop: `the ${ev.asset} on ply ${ev.ply} shows ${ev.seat}'s prey, and ${kind.reason}: pick another beat`,
      });
      continue;
    }
    const scared = reactorScared(OVERLAYS[ev.asset], kind.type);
    const key = `${player}:${kind.type}${scared ? ":scared" : ""}`;
    if (!prey.has(key))
      prey.set(key, await preyArt(player, ev.seat, kind.type, scared));
    const art = prey.get(key);
    REACTOR_ART.set(
      ev,
      "stop" in art
        ? { stop: `the ${ev.asset} on ply ${ev.ply}: ${art.stop}` }
        : art,
    );
  }
  await page?.close();
}

/* ----------------------------------------------------------- the sounds -- */

/**
 * The soundtrack, built from the site's own effects.
 *
 * Which sound a ply gets comes from the recorded notation: a term starting
 * with > or ^ is a wall, anything else is a pawn. A turn can be both, and then
 * it gets both, once each - a turn that placed two walls does not deserve two
 * wall clicks on top of each other.
 *
 * Nothing here carries the story. The video is built to read with the sound
 * off, because a feed autoplays muted; the audio is for whoever taps it.
 */

/**
 * The mix the site itself plays at, from frontend/src/lib/sounds.ts.
 *
 * A wall is deliberately quieter than a pawn there, and copying that keeps a
 * wall-heavy game from turning into a hammering.
 */
const SITE_VOLUMES = { pawn: 0.9, wall: 0.5, gameStart: 0.7, gameEnd: 0.7 };

/**
 * The meme sounds of the daily look: the files of the keys in
 * meme-sounds.mjs (MEME_DIR), which also says where they come from and why
 * they are not in the repository. The EDL names its sound cues by these keys.
 */
const meme = (name) => {
  if (!(name in MEME_SOUNDS)) {
    console.error(
      `meme sound ${name} is not known. Known: ${Object.keys(MEME_SOUNDS).join(", ")}`,
    );
    process.exit(2);
  }
  return {
    name,
    file: join(MEME_DIR, `${name}.mp3`),
    // A narrated video keeps its voice memes under the narrator (C106).
    gain: memeGainIn(name, { narrated: NARRATION.length > 0 }),
  };
};

/**
 * EVERY SOUND THAT IS NOT THE SITE'S OWN, IN ONE TABLE. Chosen by Nil
 * 2026-08-19 for the current look; the meme two are candidates until he picks.
 *
 * THIS IS THE ONE PLACE TO CHANGE THEM. Swapping any of them is editing one
 * line below - the placement, the mixing and the encoding do not care which
 * file is named. A clip that draws a YouTube copyright claim is swapped here.
 *
 * Any format ffmpeg can read works. The two sounds Nil bought are .m4a while
 * everything else here is .wav or .mp3, and NOTHING in this file treats that
 * differently: ffmpeg decodes by content, and every clip is normalised to the
 * same sample format inside the mix. There is no extension check to keep in
 * step with the file list.
 *
 *   vsStamp   lands on the VS mark's punch (current)
 *   vsMeme    lands as the opening's first name shows (daily: no riser,
 *             the name has no 1.6 s lead-in)
 *   shake     lands on the winning capture, under the screen shake (current)
 *   win       lands with the end card (current)
 *   finish    lands on the impact of the ending (daily)
 *
 * The two daily meme slots are defaults (DEFAULT_SLOT_SOUNDS in edl.mjs):
 * an EDL can name its own with vsSound and finishSound. The names map
 * vsSound -> vsMeme and finishSound -> finish; --sounds (hand renders only)
 * keeps the slot names of this table.
 *
 * Every other daily sound is a cue in the EDL.
 */
const PIXEL_PACK = join(REPO, "assets/audio/pixel_game_essentials");
const STING_DIR = join(REPO, "assets/stings");
const SOUNDS = {
  vsStamp: {
    name: "vs-b-riser",
    file: join(STING_DIR, "vs-b-riser.wav"),
    gain: 1.0,
    /*
      This one is built rather than recorded, so its impact is not at its
      start. make-stings.mjs publishes where the hit sits and stage.html
      publishes where the visual punch is; the placement below is derived from
      both, so retiming either cannot silently pull the sound off the picture.
    */
    hitOffsetSeconds: () => stingManifest.vsHitSeconds,
  },
  shake: {
    name: "die-1",
    file: join(PIXEL_PACK, "die-1.m4a"),
    gain: SHAKE_GAIN,
  },
  win: {
    name: "level-complete-1",
    file: join(PIXEL_PACK, "level-complete-1.m4a"),
    gain: WIN_GAIN,
  },
  vsMeme: meme(DEFAULT_SLOT_SOUNDS.vsSound),
  finish: meme(DEFAULT_SLOT_SOUNDS.finishSound),
};

/**
 * Audition plumbing, so one capture can carry a different candidate per
 * style: `--sounds finish=shotgun-4` for every style, or `daily:finish=shotgun-4`
 * for one. Only the meme slots take a candidate.
 */
const soundsFor = (styleName) => {
  const picked = EDL
    ? {
        ...SOUNDS,
        // A narrated list has no VS sound (edl.mjs, C106).
        vsMeme: EDL.vsSound === undefined ? null : meme(EDL.vsSound),
        finish: meme(EDL.finishSound),
      }
    : { ...SOUNDS };
  for (const entry of String(arg("sounds", "")).split(",").filter(Boolean)) {
    const m = entry.match(/^(?:([a-z]+):)?(finish|vsMeme)=([\w-]+)$/);
    if (!m) {
      console.error(
        `--sounds entry "${entry}" is not [style:]finish|vsMeme=<candidate>`,
      );
      process.exit(2);
    }
    if (!m[1] || m[1] === styleName) picked[m[2]] = meme(m[3]);
  }
  return picked;
};

/*
  The riser is generated, not recorded, and it is deliberately NOT committed:
  make-stings.mjs is deterministic, so the stings are rebuilt here when a wav
  is missing or stings.json is older than this renderer. That keeps the
  repository free of generated audio without making a fresh checkout render
  a silent VS screen.
*/
/**
 * Whether every sting and every time in stings.json is there (make-stings.mjs
 * --check, which owns that list). A copy with a time missing was once never
 * rebuilt: its cue went to NaN and every render failed in the mix (Wall
 * Game Director, 2026-10-29, main 10f2b1ca).
 */
const MAKE_STINGS = join(HERE, "make-stings.mjs");
const stingsReady = () =>
  spawnSync(process.execPath, [MAKE_STINGS, "--check"], { stdio: "ignore" })
    .status === 0;
if (AUDIO && !stingsReady()) {
  log("stings missing or out of date; running make-stings.mjs");
  execFileSync(process.execPath, [MAKE_STINGS], { stdio: "inherit" });
  if (!stingsReady()) {
    throw new Error("make-stings.mjs ran, and its --check still fails");
  }
}

const stingManifest = AUDIO
  ? JSON.parse(readFileSync(join(STING_DIR, "stings.json"), "utf8"))
  : { vsHitSeconds: 0 };

/**
 * The music as mix parts (mix-loudness.mjs Music), one per played cue
 * (CUES). The first starts at `musicStart`; a later one at the beat start of
 * its ply (`beatStartAt`), where the part before it fades out. The last part
 * fades to `bed` at `musicEndAt`, as the one track did before there were
 * cues, so a one-cue video mixes exactly as before.
 * @param {{ beatStartAt: Map<number, number>, musicStart: number,
 *           musicEndAt: number, bed: number }} at
 */
const musicParts = ({ beatStartAt, musicStart, musicEndAt, bed }) => {
  const startOf = (k) => {
    if (k === 0) return musicStart;
    const t = beatStartAt.get(CUES[k].fromPly);
    if (t === undefined) {
      throw new Error(`music cue ${k} at ply ${CUES[k].fromPly} never played`);
    }
    return t;
  };
  return CUES.map((c, k) => {
    const last = k === CUES.length - 1;
    return {
      file: c.file,
      start: startOf(k),
      endAt: last ? musicEndAt : startOf(k + 1) + CUE_FADE_OUT,
      bed: last ? bed : 0,
      // Every track at one level (music-tracks.mjs musicGain).
      volume: MUSIC_VOLUME * musicGain(c.track),
      fadeIn: k === 0 ? MUSIC_FADE_IN : CUE_FADE_IN,
      fadeOut: last ? MUSIC_FADE_OUT : CUE_FADE_OUT,
    };
  });
};

/**
 * Mix the cues the composer recorded, and the music parts (musicParts) under
 * them.
 *
 * Every cue carries the second its frame went into the timeline, so a sound
 * cannot drift off its picture when a beat is retimed or a swing move holds
 * longer than a routine one.
 *
 * The music starts at `musicStart` and its last fade COMPLETES at
 * `musicEndAt`, the moment the last sting arrives. Measured 2026-08-19: with the fade spread
 * over the end card, the last second of it carried music at -17.5 dB peak
 * where a no-music build is digital silence - and the bed is three times
 * louder than when Nil first called the win screen too loud. The riser owns
 * the VS moment; the last sting should own the end.
 *
 * NO DYNAMICS ARE APPLIED TO THE MUSIC. There used to be a sidechain
 * compressor keyed on the effects, added when the music sat at 0.3 and might
 * have buried a click. At 0.8s per move with a 320ms release the music never
 * recovered between moves, so it pumped on every single move for the whole
 * video - Nil heard it and asked whether he was imagining it. He was not.
 * MUSIC_VOLUME WAS 0.9 AND IS NOW 0.3, AND THAT IS A RESTORATION RATHER THAN A
 * RETUNE. Measured 2026-08-20: the compressor had been holding the music down
 * by 9.45 dB CONTINUOUSLY - not a dip on each hit - so the mix Nil approved
 * was one where the music was ~9.5 dB below what the constant said.
 *
 * Returns the track, and each meme sound's loudness over the rest of the
 * mix with the master's measure (mix-loudness.mjs) for the RESULT line;
 * both null when no sound exists. A master outside the gate (masterFault)
 * fails the render.
 */
/** Each sound file's length, read once (mix-loudness.mjs soundSeconds). */
const soundLengths = new Map();
/**
 * The cues the mix plays: those whose file exists, each meme sound under an
 * overlay clip's own sound ducked (mix-loudness.mjs withDucks). A render's
 * mix and a lint's measure both take these, so they agree.
 */
const mixCues = (cues) =>
  withDucks(
    cues.filter((e) => existsSync(e.file)),
    (file) => {
      if (!soundLengths.has(file)) {
        soundLengths.set(file, soundSeconds(FFMPEG, file));
      }
      return soundLengths.get(file);
    },
  );

/**
 * When a sound's last sample over SOUND_FLOOR_DB plays, at its gain, in
 * seconds from the file's start (decoded at 8 kHz, as the silence measure
 * hears it): the puzzle's rewind waits for the finish sound's end (Wall
 * Game Director, 2026-11-22: the finish must not run under rewind-1).
 * @param {{ file: string, gain: number, rate?: number }} sound
 */
const audibleEndSeconds = (sound) => {
  if (!existsSync(sound.file)) return 0;
  const raw = ff([
    "-i",
    sound.file,
    "-ac",
    "1",
    "-ar",
    "8000",
    "-f",
    "s16le",
    "pipe:1",
  ]);
  const x = new Int16Array(Uint8Array.from(raw).buffer);
  const floor = 32768 * 10 ** (SOUND_FLOOR_DB / 20);
  let last = -1;
  for (let i = 0; i < x.length; i += 1) {
    if (Math.abs(x[i]) * sound.gain > floor) last = i;
  }
  return (last + 1) / 8000 / (sound.rate ?? 1);
};

const buildAudio = ({ cues, totalSeconds, music, work, narration }) => {
  const present = mixCues(cues);
  const absent = cues.filter((e) => !existsSync(e.file));
  // A daily video plays exactly its list: a sound left out is a wrong
  // video, not a warning. A hand render still mixes what it has.
  if (EDL && absent.length > 0) {
    throw new Error(
      `sounds missing, so the video would not play its list: ${[...new Set(absent.map((e) => e.file))].join(", ")}`,
    );
  }
  for (const missing of absent) {
    log(`WARNING: sound missing, left out of the mix: ${missing.file}`);
  }
  if (present.length === 0)
    return { audioPath: null, loudness: null, mixed: [] };
  const graph = mixGraph({ cues: present, totalSeconds, music, narration });
  const { inputs, chains } = graph;
  // The whole mix fades over its last END_FADE_SECONDS, so no sound stops
  // at full level at the loop's seam.
  const finish =
    `atrim=0:${totalSeconds.toFixed(3)},` +
    `afade=t=out:st=${Math.max(0, totalSeconds - END_FADE_SECONDS).toFixed(3)}:d=${END_FADE_SECONDS}`;
  // The master (mix-loudness.mjs): pass 1 measures the mix, pass 2 (encode)
  // gives it one gain to the feed level and a true-peak limiter. A draft
  // gets the same master, so it sounds as the final does.
  const mixLufs = mixIntegrated(FFMPEG, graph, `${finish},`);

  // What went into the mix, so its parts can be rebuilt and measured apart.
  writeFileSync(
    join(work, "audio-plan.json"),
    JSON.stringify(
      {
        totalSeconds,
        music,
        cues: present,
        ...(narration ? { narration } : {}),
      },
      null,
      1,
    ),
  );
  const audioPath = join(work, "track.m4a");
  const encode = ({ limitDbtp, makeupDb }) => {
    const { gainDb, filters } = masterFilters(mixLufs, limitDbtp, makeupDb);
    ff([
      ...inputs,
      "-filter_complex",
      [...chains, `[mix]${filters},${finish}[out]`].join(";"),
      "-map",
      "[out]",
      "-c:a",
      "aac",
      "-b:a",
      MASTER_AAC_BITRATE,
      audioPath,
    ]);
    return measureMaster(FFMPEG, audioPath, gainDb);
  };
  const master = runMaster(encode, log);
  const masterProblem = masterFault(master);
  if (masterProblem) throw new Error(masterProblem);
  // A measure that cannot run is reported, not fatal: the gate fails it.
  let loudness;
  try {
    loudness = memeLoudness({
      ffmpeg: FFMPEG,
      cues: present,
      totalSeconds,
      music,
    });
  } catch (err) {
    loudness = { error: String(err.message ?? err).slice(0, 300) };
  }
  // The memes are measured in the mix before the master gain, so
  // MAX_MEME_LUFS (daily/quality.mjs) passes the same mixes as before it.
  return { audioPath, loudness: { ...loudness, master }, mixed: present };
};

/* ----------------------------------------------------------- compose it -- */

/**
 * A player's identity as the stage needs it.
 *
 * The label under a name says whether the seat was a person or one of our
 * bots, which is true, comes straight from the record, and gives away nothing
 * about who won. It is also the one fact about this game that is worth
 * advertising: a bot ladder is what the site has and the competitor does not.
 */
const seatLabel = (playerId) =>
  apiPlayers.find((p) => p.playerId === playerId)?.configType === "bot"
    ? "bot"
    : "player";

const side = (playerId) => {
  const [r, g, b] = accents[playerId];
  const rgb = (alpha) => `rgba(${r},${g},${b},${alpha})`;
  return {
    name: nameOf(playerId),
    portrait: fileUrl(portraits[playerId]),
    hex: `rgb(${r},${g},${b})`,
    soft: rgb(0.16),
    sub: seatLabel(playerId),
    // Colour at the portrait end, fading into the frame at the other - so the
    // two banners read as two players rather than two rectangles.
    gradient: `linear-gradient(100deg, ${rgb(0.95)} 0%, ${rgb(0.62)} 44%, rgba(11,15,28,0.92) 100%)`,
    gradientMirrored: `linear-gradient(260deg, ${rgb(0.95)} 0%, ${rgb(0.62)} 44%, rgba(11,15,28,0.92) 100%)`,
  };
};

/**
 * Where a cell sits on the captured board image, as fractions of its width
 * and height: GRID.x(u) and GRID.y(v) map a coordinate in cells (an integer
 * is the line between two cells) to the image, as the page drew the cells
 * (board-grid.mjs).
 *
 * The capture clip is the replay page's grid plus PAD on every side, so the
 * grid spans [pad, 1 - pad]. Rows are counted the way standard notation counts
 * them (shared/domain/standard-notation.ts): row 1 is the bottom row, and the
 * replay page draws it at the bottom.
 */
const GRID = {
  ...boardGrid({
    clip,
    first: cellRects.first,
    last: cellRects.last,
    cols: replay.state.config.boardWidth,
    rows: replay.state.config.boardHeight,
  }),
  pad: PAD / clip.width,
};
const cellAt = ([row, col]) => ({
  x: GRID.x(col + 0.5),
  y: GRID.y(row + 0.5),
});

/**
 * The cell a turn is about: where its pawn landed, or else where its first
 * wall went, as a 0-based [row from the top, column]. Null when the notation
 * names no cell (a resignation has no move). A pawn that steps twice in one
 * turn lands on its LAST cell: "Cb4.Cb5" is about b5 (z5S6UPIi ply 39, render
 * vet 2026-11-01: the capture picture looked for the caught mouse on b4 and
 * left the page's two small pawns on the catch). The move that ends the game
 * with a catch is about the catch's cell: a turn of two pawns can name the
 * other one first.
 */
const cellOfPly = (plyIndex) => {
  if (CATCH && plyIndex === history.length - 1) return CATCH.cell;
  const terms = String(history[plyIndex]?.notation ?? "")
    .split(".")
    .filter(Boolean);
  const parse = (term) => {
    const m = term.match(/^[>^A-Z]?([a-z])(\d+)$/);
    if (!m) return null;
    return [GRID.rows - Number(m[2]), m[1].charCodeAt(0) - "a".charCodeAt(0)];
  };
  const pawns = terms.filter((t) => !t.startsWith(">") && !t.startsWith("^"));
  // The first pawn that moved, at its last step (its letter, C M D or E:
  // shared/domain/standard-notation.ts).
  const pawn = pawns.filter((t) => t[0] === pawns[0]?.[0]).at(-1);
  return (pawn && parse(pawn)) ?? (terms[0] ? parse(terms[0]) : null);
};

/**
 * An EDL cell or wall as the box it covers, in cells: [top, left, bottom,
 * right], with row 0 at the top. A cell is its square; a wall is a thin strip
 * on the cell's edge: ^h4 on the top edge of h4, >h4 on its right edge
 * (shared/domain/standard-notation.ts).
 */
const termBox = (term) => {
  const m = term.match(/^([>^]?)([a-z])(\d+)$/);
  const row = GRID.rows - Number(m[3]);
  const col = m[2].charCodeAt(0) - "a".charCodeAt(0);
  if (m[1] === "^") return [row - 0.1, col, row + 0.1, col + 1];
  if (m[1] === ">") return [row, col + 0.9, row + 1, col + 1.1];
  return [row, col, row + 1, col + 1];
};

/**
 * Which side of a beat's mouse its bubble goes on: up, right, left or down,
 * whichever leaves the bubble farthest from every other pawn the page drew at
 * that position (Wall Game PM, 2026-10-26: the relief beat is "the cat
 * missed", so the bubble must never hide the cat). A side that would leave
 * the board is not a choice; on a tie the earlier side wins. A side in
 * `onPawn` (its mark, measured, hides another pawn) is taken only when every
 * side is, and then the render stops (mark-covers-pawn); a side in `covered`
 * (its mark covers a wall) only when every side left is (Wall Game
 * Director, 2026-10-29). A pawn comes first: the vet of v-2026-10-30-5 found
 * the "!" of the mouse on a1 over the cat on b1 for 1.1 s, because "up"
 * covered a wall and a wall then outranked the cat.
 * A side as near another pawn as to its own (a cell) reads as that pawn's
 * mark: it ranks under a side that covers a wall (vet of v-2026-10-31-16:
 * the scared "!" of the mouse on g3 went to g2, right of the cat on f2,
 * because "up" covered ^f3, and it read as the cat's).
 */
const OWN_MARK_CELLS = 1;
const BUBBLE_SIDES = {
  up: [0, -1],
  right: [1, 0],
  left: [-1, 0],
  down: [0, 1],
};
const bubbleSide = (
  boardIndex,
  at,
  covered = new Set(),
  onPawn = new Set(),
  cut = new Set(),
) => {
  // One cell in each axis, so a board with rows != cols measures true cells.
  const cellX = GRID.pitchX;
  const cellY = GRID.pitchY;
  const away = (p, x, y) => Math.hypot((p.x - x) / cellX, (p.y - y) / cellY);
  const others = (pawnSpots.get(boardIndex) ?? []).filter(
    (p) => away(p, at.x, at.y) > 0.3,
  );
  // Rank: hides no pawn, then reads as no other pawn's, then is cut by no
  // edge (`cut`: its mark, measured, runs off the board; Wall Game
  // Director, 2026-11-05: the drop beside Csp's h1 mouse was cut at the
  // board's right edge), then covers no wall, then the most room.
  let best = "up";
  let bestRank = [-1, -1, -1, -1, -1];
  const better = (a, b) => {
    for (let i = 0; i < a.length; i += 1) {
      if (Math.abs(a[i] - b[i]) > 1e-9) return a[i] > b[i];
    }
    return false;
  };
  for (const [side, [dx, dy]] of Object.entries(BUBBLE_SIDES)) {
    const x = at.x + dx * cellX;
    const y = at.y + dy * cellY;
    if (x < GRID.pad || x > 1 - GRID.pad || y < GRID.pad || y > 1 - GRID.pad)
      continue;
    const room = Math.min(Infinity, ...others.map((p) => away(p, x, y)));
    const rank = [
      onPawn.has(side) ? 0 : 1,
      room > OWN_MARK_CELLS + 1e-6 ? 1 : 0,
      cut.has(side) ? 0 : 1,
      covered.has(side) ? 0 : 1,
      room,
    ];
    if (better(rank, bestRank)) {
      best = side;
      bestRank = rank;
    }
  }
  return best;
};

/**
 * Where a stamp or trap word goes (stamp-spot.mjs), over the position after
 * `boardIndex` plies: it avoids the pawns the page drew there (their
 * measured boxes), the cell and walls of the move `plyIndex`, and
 * `extraWalls` (a trap's). `size` is the word's measured box; `pop`
 * (stampSpot) is where its slam starts.
 */
const placeStamp = (boardIndex, plyIndex, size, extraWalls, punchFrom) => {
  const ofCells = ([top, left, bottom, right]) => [
    GRID.x(left),
    GRID.y(top),
    GRID.x(right),
    GRID.y(bottom),
  ];
  const cell = cellOfPly(plyIndex);
  const moveWalls = String(history[plyIndex]?.notation ?? "")
    .split(".")
    .filter((t) => t.startsWith(">") || t.startsWith("^"));
  const avoid = [
    ...(pawnSpots.get(boardIndex) ?? []).map((p) => [
      p.x - p.w / 2,
      p.y - p.h / 2,
      p.x + p.w / 2,
      p.y + p.h / 2,
    ]),
    ...(cell ? [ofCells([cell[0], cell[1], cell[0] + 1, cell[1] + 1])] : []),
    ...[...moveWalls, ...extraWalls].map((t) => ofCells(termBox(t))),
  ];
  return stampSpot({
    size,
    pad: GRID.pad,
    avoid,
    cellArea: GRID.pitchX * GRID.pitchY,
    focus: cell ? cellAt(cell) : null,
    punchFrom,
  });
};

/** The centre of an EDL cell on the board image (0..1), for the mouse overlays. */
const cellAtTerm = (term) => {
  const [top, left] = termBox(term);
  return cellAt([top, left]);
};

/** A 0-based [row from the top, column] as an EDL cell: [7, 6] is g1 on 8 rows. */
const termOfCell = ([row, col]) =>
  `${String.fromCharCode(97 + col)}${GRID.rows - row}`;

/** The cell of a pawn as the page drew it (pawnSpots). */
const drawnPawnCell = (p) =>
  termOfCell([
    Math.round((p.y - GRID.y(0)) / GRID.pitchY - 0.5),
    Math.round((p.x - GRID.x(0)) / GRID.pitchX - 0.5),
  ]);
/** The cell under a point of the board image (0..1). */
const cellUnder = (x, y) =>
  termOfCell([
    Math.floor((y - GRID.y(0)) / GRID.pitchY),
    Math.floor((x - GRID.x(0)) / GRID.pitchX),
  ]);
/**
 * The width of a wall's groove, the gap between two cells, as fractions of
 * the board image: `x` for a vertical wall, `y` for a horizontal one.
 */
const GROOVE = { x: GRID.pitchX - GRID.cellX, y: GRID.pitchY - GRID.cellX };
/**
 * The walls the page drew on a board (wallSpots), each as the groove it
 * fills: the gap between two cells wide, a pitch long, named in notation.
 */
const wallBoxes = (boardIndex) =>
  (wallSpots.get(boardIndex) ?? []).map((w) => {
    const bw = w.vertical ? GROOVE.x : GRID.pitchX;
    const bh = w.vertical ? GRID.pitchY : GROOVE.y;
    return {
      x0: w.x - bw / 2,
      y0: w.y - bh / 2,
      x1: w.x + bw / 2,
      y1: w.y + bh / 2,
      what: w.vertical
        ? `wall >${cellUnder(w.x - GRID.pitchX / 2, w.y)}`
        : `wall ^${cellUnder(w.x, w.y + GRID.pitchY / 2)}`,
    };
  });
/**
 * How far box `b` ({x, y, w, h}) goes into box `k` ({x0, y0, x1, y1}), in
 * this board's cells (mark-fit.mjs depthInto).
 */
const depthInto = (b, k) => boxDepth(b, k, GRID.pitchX, GRID.pitchY);

/**
 * An EDL wall as the line it draws on the board image, [x1, y1, x2, y2] in
 * 0..1: ^h4 is the top edge of h4, >h4 its right edge.
 */
const wallLine = (term) => {
  const m = term.match(/^([>^])([a-z])(\d+)$/);
  const row = GRID.rows - Number(m[3]);
  const col = m[2].charCodeAt(0) - "a".charCodeAt(0);
  return m[1] === "^"
    ? [GRID.x(col), GRID.y(row), GRID.x(col + 1), GRID.y(row)]
    : [GRID.x(col + 1), GRID.y(row), GRID.x(col + 1), GRID.y(row + 1)];
};

/**
 * wallLine for a highlight over the position after `boardIndex` plies, held
 * to where the page drew that wall: a highlight more than 1 css px off every
 * wall the page drew there stops the render (Nil, 2026-10-26, on a glow off
 * its wall: "editing errors shouldn't make it to me").
 */
const WALL_TOLERANCE = { x: 1 / clip.width, y: 1 / clip.height };
const litWallLine = (term, boardIndex) => {
  const line = wallLine(term);
  if (!onSiteWall(line, wallSpots.get(boardIndex) ?? [], WALL_TOLERANCE)) {
    throw new Error(
      `the highlight of ${term} after ply ${boardIndex - 1} is not on a wall the page drew there`,
    );
  }
  return line;
};

/**
 * A wall's owner's colour (the seat's accent): the seat whose move placed
 * it, from REPLAYED.movers (the game state's turn, not the ply's parity: a
 * custom setup can start with player 2; VR1, review 106 C1). Only an EDL
 * lights walls, so REPLAYED is there.
 */
const wallOwnerRgb = (term) => {
  const i = history.findIndex((h) =>
    String(h.notation ?? "")
      .split(".")
      .includes(term),
  );
  // A start wall has no owner: it keeps its grey (Kw8fr9S6's ply-26 trap
  // lights the start wall ^g4 with the two walls the players placed).
  if (i < 0 && START_WALL_TERMS.has(term)) return START_WALL_RGB;
  if (i < 0) throw new Error(`no move of the game placed the wall ${term}`);
  if (!REPLAYED) throw new Error(`the wall ${term} is lit with no EDL`);
  return `rgb(${accents[REPLAYED.movers[i]].join(",")})`;
};
/**
 * The outer cells' box, as fractions of the image: a lit wall ends at its
 * edge, where the page's wall at the board's edge ends (measured on item
 * 13's >d1, 2026-10-30: the page's wall ends at the cell's edge, half a
 * groove inside GRID.y(rows)).
 */
const GRID_BOX = [
  GRID.x(0) + GROOVE.x / 2,
  GRID.y(0) + GROOVE.y / 2,
  GRID.x(GRID.cols) - GROOVE.x / 2,
  GRID.y(GRID.rows) - GROOVE.y / 2,
];
/**
 * The stage's lit walls (paintTrap) for the wall terms `terms` over the
 * position after `boardIndex` plies: each wall's line and its owner's
 * colour, the groove's width and the outer cells' box.
 * @param {string[]} terms
 * @param {number} boardIndex
 */
const litWalls = (terms, boardIndex) => ({
  walls: terms.map((w) => litWallLine(w, boardIndex)),
  colors: terms.map(wallOwnerRgb),
  groove: GROOVE,
  box: GRID_BOX,
});

/**
 * The punch-in that frames every term of a zoom: the scale, at most
 * `maxScale`, at which their box plus ZOOM_MARGIN cells fills the frame, and
 * the transform origin that puts the box's centre in the middle of it.
 *
 * With origin O and scale s, the image point p shows at O + s(p - O), so the
 * visible window is [O - O/s, O + (1 - O)/s] and its centre is the box's
 * centre C when O = (sC - 0.5) / (s - 1). O is kept inside the board, which
 * keeps every edge of the magnified board outside the frame.
 */
const ZOOM_MARGIN = 0.75;
/**
 * A zoom never cuts a pawn in half at the frame's edge (Wall Game Director,
 * 2026-10-29: the zoom on VX-IPenv ply 12 cut the red cat on f2). When the
 * window shows a pawn of `boards` (the board indexes the zoom shows) only
 * in part, it either grows until each such pawn is fully inside (the pawn
 * joins the box; a grown window can catch the next pawn, so it repeats), or
 * closes in on the same centre until each is fully outside, while it still
 * holds the terms plus CLOSE_MARGIN cells, at most CLOSE_MOST times the
 * scale asked and never above the EDL's largest zoom scale. Of the two, the scale nearer to
 * the one asked wins; a tie grows. The hold drifts `drift` above the scale
 * (zoomAt), and with one origin the windows nest: a pawn is safe for the
 * whole hold when it is whole in the smallest window or unseen in the
 * largest. A pawn left out still crosses the edge during the push and the
 * pull-out, as the camera moves. The 1.05 floor is for the frame asked; a grown window may go
 * down to 1.0, the whole board, which cuts nothing (only a drift above 1.0
 * can, and then a WARNING says so). Each change and each pawn still cut
 * also goes to `report(kind, message)` for the lint (edl.mjs LINT_KINDS
 * "zoom-scale", "zoom-cuts-pawn").
 */
const PAWN_AIR = 0.1;
const CLOSE_MARGIN = 0.3;
const CLOSE_MOST = 1.1;
const frameZoom = (
  terms,
  maxScale,
  { boards, drift = 0, label, report = () => {} },
) => {
  const boxes = terms.map(termBox);
  /** The terms' box plus `margin` cells, in cells. */
  const spanOf = (margin) => ({
    top: Math.min(...boxes.map((b) => b[0])) - margin,
    left: Math.min(...boxes.map((b) => b[1])) - margin,
    bottom: Math.max(...boxes.map((b) => b[2])) + margin,
    right: Math.max(...boxes.map((b) => b[3])) + margin,
  });
  const centreOf = (box) => ({
    x: GRID.x((box.left + box.right) / 2),
    y: GRID.y((box.top + box.bottom) / 2),
  });
  // At 1.0 any origin shows the whole board; the centre is where a drift
  // pushes in.
  const at = (scale, centre) => {
    const origin = (c) =>
      Math.max(
        0,
        Math.min(1, scale === 1 ? c : (scale * c - 0.5) / (scale - 1)),
      );
    return { scale, x: origin(centre.x), y: origin(centre.y) };
  };
  /** The scale at which `box` fills the frame `less` below its peak. */
  const fill = (box, floor, less) => {
    const w = (box.right - box.left) * GRID.pitchX;
    const h = (box.bottom - box.top) * GRID.pitchY;
    return Math.max(floor, Math.min(maxScale, 1 / Math.max(w, h) - less));
  };
  /** The window on the board image at `up` above the zoom's scale, 0..1. */
  const windowOf = (z, up) => {
    const s = z.scale + up;
    return {
      x0: z.x - z.x / s,
      x1: z.x + (1 - z.x) / s,
      y0: z.y - z.y / s,
      y1: z.y + (1 - z.y) / s,
    };
  };
  const eps = 1e-6;
  const pawns = boards.flatMap((b) => pawnSpots.get(b) ?? []);
  /**
   * The pawns that the window cuts at some time of the hold: not whole in
   * its smallest window (the peak) and seen in its largest (the hold's
   * start).
   */
  const cutBy = (z) => {
    const small = windowOf(z, drift);
    const large = windowOf(z, 0);
    return pawns.filter((p) => {
      const [x0, x1, y0, y1] = [
        p.x - p.w / 2,
        p.x + p.w / 2,
        p.y - p.h / 2,
        p.y + p.h / 2,
      ];
      const whole =
        x0 >= small.x0 - eps &&
        x1 <= small.x1 + eps &&
        y0 >= small.y0 - eps &&
        y1 <= small.y1 + eps;
      const seen =
        x0 < large.x1 && x1 > large.x0 && y0 < large.y1 && y1 > large.y0;
      return seen && !whole;
    });
  };
  const cells = (ps) => [...new Set(ps.map(drawnPawnCell))].join(", ");

  const box = spanOf(ZOOM_MARGIN);
  // As before T9: no drift in the asked fit, so a zoom that cuts no pawn
  // is the same to the byte.
  const asked = at(fill(box, 1.05, 0), centreOf(box));
  const cut = cutBy(asked);
  if (cut.length === 0) return asked;

  let grown = asked;
  const grownBox = { ...box };
  const grownFor = [];
  for (let pass = 0; pass < 6 && cutBy(grown).length > 0; pass += 1) {
    for (const p of cutBy(grown)) {
      grownFor.push(p);
      grownBox.top = Math.min(
        grownBox.top,
        (p.y - p.h / 2 - GRID.y(0)) / GRID.pitchY - PAWN_AIR,
      );
      grownBox.left = Math.min(
        grownBox.left,
        (p.x - p.w / 2 - GRID.x(0)) / GRID.pitchX - PAWN_AIR,
      );
      grownBox.bottom = Math.max(
        grownBox.bottom,
        (p.y + p.h / 2 - GRID.y(0)) / GRID.pitchY + PAWN_AIR,
      );
      grownBox.right = Math.max(
        grownBox.right,
        (p.x + p.w / 2 - GRID.x(0)) / GRID.pitchX + PAWN_AIR,
      );
    }
    grown = at(fill(grownBox, 1, drift), centreOf(grownBox));
  }

  const must = spanOf(CLOSE_MARGIN);
  const holds = (z) => {
    const v = windowOf(z, drift);
    return (
      Math.max(0, GRID.x(must.left)) >= v.x0 - eps &&
      Math.min(1, GRID.x(must.right)) <= v.x1 + eps &&
      Math.max(0, GRID.y(must.top)) >= v.y0 - eps &&
      Math.min(1, GRID.y(must.bottom)) <= v.y1 + eps
    );
  };
  // At most CLOSE_MOST above the scale asked, and never above the largest
  // scale an EDL may ask for (Wall Game Director, 2026-10-29, after Video
  // Reviewer 2 found "nearer wins" alone took 2.00 to 2.51 and 3.0 to
  // almost 5). Above the cap, close-in is no candidate and the zoom grows.
  const cap = Math.min(asked.scale * CLOSE_MOST, EDL_LIMITS.zoomScale[1]);
  let closer = null;
  let closeStop = "cap";
  for (let step = 1; asked.scale + step / 100 <= cap + eps; step += 1) {
    const z = at(asked.scale + step / 100, centreOf(box));
    if (!holds(z)) {
      closeStop = "frame";
      break;
    }
    if (cutBy(z).length === 0) {
      closer = z;
      break;
    }
  }
  const noCloser =
    closeStop === "frame"
      ? " (it cannot close in and keep the frame)"
      : ` (closing in needs more than ${cap.toFixed(2)}, the cap)`;

  const z =
    closer && closer.scale - asked.scale < asked.scale - grown.scale
      ? closer
      : grown;
  const change =
    z === closer
      ? `${label}: ${asked.scale.toFixed(2)} -> ${z.scale.toFixed(2)}, the window closes in and leaves the pawn on ${cells(cut)} out (to show it whole: ${grown.scale.toFixed(2)})`
      : `${label}: ${asked.scale.toFixed(2)} -> ${z.scale.toFixed(2)}, the window grows and shows the pawn on ${cells(grownFor)} whole${closer ? "" : noCloser}`;
  log(change);
  report("zoom-scale", change);
  const still = cutBy(z);
  if (still.length > 0) {
    const message = `${label} still cuts the pawn on ${cells(still)} at the frame's edge`;
    log(`WARNING: ${message}`);
    report("zoom-cuts-pawn", message);
  }
  return z;
};

if (EDL) {
  if (EDL.gameId !== GAME_ID) {
    console.error(`the EDL is for game ${EDL.gameId}, not ${GAME_ID}`);
    await browser.close();
    process.exit(2);
  }
  const problems = checkEdlAgainstGame(EDL, {
    notations: history.map((h) => h.notation),
    cols: GRID.cols,
    rows: GRID.rows,
    initialState: replay.state.initialState,
  });
  if (problems.length > 0) {
    console.error(`the EDL does not fit the game:\n  ${problems.join("\n  ")}`);
    await browser.close();
    process.exit(2);
  }
  // Every highlight on its wall before a frame is composed.
  for (const ev of EDL.events.filter((e) => e.kind === "trap")) {
    for (const w of ev.walls) litWallLine(w, ev.ply + 1);
  }
}

/** The music cues this render plays (playedCues): none with --no-music. */
const CUES = playedCues(START_PLY, LAST_BOARD - 1);
/**
 * The daily look's credit (music-tracks.mjs): each track that played and the
 * game sounds, on the video over its ending as one line per track (stage.html
 * #credit), and as one line of text in RESULT, so the post can carry the same
 * words.
 */
/** Each different track that played, once, in the order it first played. */
const PLAYED_TRACKS = [
  ...new Map(CUES.map((c) => [c.track.file, c.track])).values(),
];
const CREDIT_LINES = EDL ? creditLines(PLAYED_TRACKS) : null;
const CREDIT = CREDIT_LINES ? creditLine(PLAYED_TRACKS) : null;
/** How long the race counter takes to give its place to the credit. */
const CREDIT_FADE_SECONDS = 0.3;

/**
 * Each player's steps to their target at every position, from the game
 * record through shared/domain (race-replay.ts), the same numbers the
 * daily picker ranks by. The daily look shows them all video long (audit
 * item 1); a variant where a side hunts nothing (Survival) shows no counter,
 * and an EDL that flashes the counter there is refused.
 */
/** The game replayed from its moves: each position's state and walks. */
const REPLAYED = EDL
  ? replayDistances({
      variant: replay.state.config.variant,
      boardWidth: GRID.cols,
      boardHeight: GRID.rows,
      initialState: replay.state.initialState,
      moves: history.map((h) => h.notation),
    })
  : null;
const RACE_DISTANCES =
  REPLAYED && REPLAYED.distances.every((d) => d[1] !== null && d[2] !== null)
    ? REPLAYED.distances
    : null;

/** The catch the game ended with (race-replay.ts catchOf), or null. */
const CATCH =
  REPLAYED && FINISH_WORD === "CAUGHT"
    ? catchOf(
        replay.state.config.variant,
        REPLAYED.states[REPLAYED.movers.length].pawns,
        { winner: outcome.winnerId, mover: REPLAYED.movers.at(-1) },
      )
    : null;

/**
 * The pawns the page drew on board `i`, each with its owner, type and cell
 * (spotOf).
 */
const pawnsOn = (i) => {
  const taken = new Map();
  const spots = pawnSpots.get(i) ?? [];
  return boardPawns(REPLAYED.states[i].pawns).flatMap((p) => {
    const at = cellAt(p.cell);
    const here = spots.filter(
      (s) =>
        Math.abs(s.x - at.x) < GRID.pitchX / 2 &&
        Math.abs(s.y - at.y) < GRID.pitchY / 2,
    );
    const n = taken.get(p.cell.join()) ?? 0;
    taken.set(p.cell.join(), n + 1);
    const color = pawnOf(cardFor(p.playerId).src, ORIGIN)?.color;
    const spot = spotOf(here, { type: p.type, color }, n);
    return spot
      ? [{ ...spot, player: p.playerId, type: p.type, cell: p.cell }]
      : [];
  });
};
/** The faces on each board, by pawnKey (pawn-faces.mjs). */
const facesWith = (result) =>
  boardFaces(REPLAYED.states, result).map((faces, i) => {
    const on = pawnsOn(i).map((p) => ({ ...p, cell: termOfCell(p.cell) }));
    for (const player of calledScared(EVENTS, i, on)) {
      const key = pawnKey({ player, type: "mouse" });
      if (faces.get(key) !== "caught") faces.set(key, "scared");
    }
    return faces;
  });
/**
 * Whether the last board has its result as it lands: where the last move made
 * it. A resignation or a loss on time comes later, and until the video shows it
 * (tellsResult) the pawns have the faces of the position (Wall Game Director,
 * 2026-12-29, lYmH2P5L: the cat laughed before "Bro resigns").
 */
const RESULT_LANDS = ENDS_BY_MOVE.includes(outcome?.reason);
const FACES = REPLAYED
  ? facesWith(RESULT_LANDS ? replay.state.result : undefined)
  : [];
/** The faces of the last board once the video shows a result that no move made. */
const TOLD_FACES =
  REPLAYED &&
  outcome?.winnerId &&
  !RESULT_LANDS &&
  LAST_BOARD === history.length
    ? facesWith(replay.state.result)[LAST_BOARD]
    : null;
/**
 * The face of a pawn on board `i`, or undefined for the calm one. `told`: once
 * the video shows the result (TOLD_FACES).
 */
const faceOf = (p, i, told = false) =>
  (told ? TOLD_FACES : FACES[i])?.get(pawnKey(p));
/**
 * The picture of a pawn (PAWN_FILES) with the face it has on board `i`. A
 * move changes the face as it lands, so what glides on ply `i` has board
 * `i`'s.
 */
const faceKey = (p, i, told) => {
  const face = faceOf(p, i, told);
  return face ? `${pawnKey(p)}-${face}` : pawnKey(p);
};
/** Whether a lead zoom's frame holds the first and the last cell of a step. */
const inLeadFrame = (s, lead) =>
  [s.way[0], s.way[s.way.length - 1]].every((c) =>
    insideFrame(termOfCell(c), lead.frame),
  );
/**
 * Each ply's steps (turn.mjs, C111): the pawn, its way in points, its box
 * on the board before and after, and its art. Empty for a move of walls.
 */
const TURN_STEPS = REPLAYED
  ? REPLAYED.movers.map((_, k) => {
      const [before, after] = [pawnsOn(k), pawnsOn(k + 1)];
      const steps = pageArrows(
        REPLAYED.states[k],
        REPLAYED.states[k + 1],
        replay.state.config.variant,
      ).map((a) => {
        const mine = (p) => p.player === a.playerId && p.type === a.type;
        const way = everyCell(a.routes[a.routes.length - 1]);
        // The catch: this step ends on the pawn that waits there.
        const waiting =
          CATCH && k === REPLAYED.movers.length - 1 && mine(CATCH.moved)
            ? before.find((p) => pawnKey(p) === pawnKey(CATCH.waiting))
            : undefined;
        return {
          player: a.playerId,
          type: a.type,
          way,
          points: way.map(cellAt),
          from: before.find(mine),
          to: after.find(mine),
          waiting,
        };
      });
      const lead = leadZoomAt(k);
      return lead
        ? outsideFirst(catchLast(steps), (s) => inLeadFrame(s, lead))
        : catchLast(steps);
    })
  : [];
/**
 * The pawns that ply `i` does not move but whose place or size it changes:
 * the page draws two pawns of one cell small, side by side. Each with the
 * place it gets (`to`), so it goes there while the other one glides.
 */
const pawnsResized = (i) =>
  pawnsOn(i).flatMap((p) => {
    if (TURN_STEPS[i].some((s) => pawnKey(s) === pawnKey(p))) return [];
    const to = pawnsOn(i + 1).find((q) => pawnKey(q) === pawnKey(p));
    return to && ["x", "y", "w", "h"].some((v) => Math.abs(to[v] - p[v]) > 1e-4)
      ? [{ ...p, to }]
      : [];
  });

/**
 * Where the capture picture of the last board (CAPTURE_INSIDE,
 * CAPTURE_POUNCE) stands, or null: its two pawns as they stood before the
 * last move, the capture cell's box, the two boxes, and `side`: "left" or
 * "right" for a pounce, the side of the caught pawn that the catcher takes.
 * The arrow of the catching step (stepArrow) keeps clear of it.
 */
const CAPTURE_PLACE = (() => {
  const L = LAST_BOARD;
  if (!CATCH || L !== history.length) return null;
  const { cell } = CATCH;
  const at = cellAt(cell);
  const near = (p) =>
    Math.hypot((p.x - at.x) / GRID.pitchX, (p.y - at.y) / GRID.pitchY) < 0.3;
  const after = pawnSpots.get(L) ?? [];
  const before = pawnsOn(L - 1);
  const spot = (ref) => before.find((p) => pawnKey(p) === pawnKey(ref));
  const [moved, waiting] = [spot(CATCH.moved), spot(CATCH.waiting)];
  const name = termOfCell(cell);
  // A third pawn on the cell would go under the picture.
  const there = before.filter(near).length;
  if (!moved || !waiting || there !== 1) {
    log(
      `capture picture: none, ${there} pawn(s) on ${name} before the catch, and the page shows ${moved ? "the" : "no"} pawn that comes and ${waiting ? "the" : "no"} pawn that waits`,
    );
    return null;
  }
  const [catcher, caught] =
    CATCH.moved === CATCH.hunter ? [moved, waiting] : [waiting, moved];
  const s = GRID.cellX;
  const cellBox = { x: at.x - s / 2, y: at.y - s / 2, size: s };
  // The side the last move came from, the catcher's or the caught's.
  const from =
    moved.x < at.x - GRID.pitchX * 0.3
      ? "left"
      : moved.x > at.x + GRID.pitchX * 0.3
        ? "right"
        : null;
  // What a layout would cover outside the capture cell, by name: the
  // walls of the last board, the other pawns as the page drew them, and
  // the board's edge.
  const blockers = [
    ...wallBoxes(L),
    ...after
      .filter((p) => !near(p))
      .map((p) => ({
        x0: p.x - p.w / 2,
        y0: p.y - p.h / 2,
        x1: p.x + p.w / 2,
        y1: p.y + p.h / 2,
        what: `pawn on ${cellUnder(p.x, p.y)}`,
      })),
  ];
  const refusal = (layout) => {
    const boxes = Object.values(layout);
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w));
    const y1 = Math.max(...boxes.map((b) => b.y + b.h));
    if (
      x0 < GRID.x(0) ||
      y0 < GRID.y(0) ||
      x1 > GRID.x(GRID.cols) ||
      y1 > GRID.y(GRID.rows)
    )
      return "the board's edge";
    for (const k of blockers) {
      const depth = Math.max(...boxes.map((b) => depthInto(b, k)));
      if (depth > TOUCH_CELLS) return `${k.what} (${depth.toFixed(2)} cell)`;
    }
    return null;
  };
  const sides = catcherSides({ from, walkIn: CATCH.moved !== CATCH.hunter });
  const tried = sides.map((side) => ({
    side,
    why: refusal(layoutOn(CAPTURE_POUNCE, side, cellBox)),
  }));
  const pounce = tried.find((t) => t.why === null);
  const side = pounce ? pounce.side : sides[0];
  log(
    pounce
      ? `capture picture on ${name}: pounce, to the ${side} (the move came from ${from ? `the ${from}` : "above or below"})`
      : `capture picture on ${name}: inside the cell, to the ${side}, the pounce covers ${tried.map((t) => `${t.why} to the ${t.side}`).join(", ")}`,
  );
  return {
    at,
    s,
    catcher,
    caught,
    boxes: layoutOn(pounce ? CAPTURE_POUNCE : CAPTURE_INSIDE, side, cellBox),
    side: pounce ? side : null,
  };
})();

/** A step's strong arrow (turn.mjs), whole or as far as `way`. */
const stepArrow = (s, way = null) => {
  const points = way ?? s.points;
  // The catch's picture stands where the arrow would end.
  const tight =
    Boolean(s.waiting && CAPTURE_PLACE?.side) &&
    catcherOnArrow(CAPTURE_PLACE.side, s.points);
  const oneCell = s.points.length === 2;
  return arrowSvg({
    points:
      tight && oneCell
        ? startBack(points, CAPTURE_POUNCE_ARROW.back * GRID.pitchX)
        : points,
    color: side(s.player).hex,
    pitch: GRID.pitchX,
    head: way === null,
    ...(s.waiting && { cell: GRID.cellX }),
    ...(tight && { trim: CAPTURE_POUNCE_ARROW.trim }),
  });
};
/**
 * The page's own board pictures. What reads a cell's colour or cuts out a
 * pawn reads these: the strong arrow (TURN_LOOK) can fill a cell's edge.
 */
const pageFrames = [...boardFrames];
/** Each pawn's art as a file (TURN_BOARDS), by faceKey. */
const PAWN_FILES = new Map();
/** The events that shake or tap a pawn in its cell (stage.html paintBeat). */
const SHAKING = ["scared", "laugh", "knock"];
/**
 * The board pictures in the look of C111 (turn-boards.mjs), and
 * `boardFrames` with the strong arrows. null without an edit list;
 * {recapture}: the capture is older than the pawn art, which a live capture
 * mends (turn-art); {stop}: why no capture can (turn-pawn). A board with a
 * face on it is drawn again also after a move of walls. `calm`: the same
 * position with every pawn's calm face, for the opening and under a laugh
 * (Wall Game Director, 2026-12-27). `loose`: for each event that
 * shakes a pawn (SHAKING), by the cell of a pawn on an arrow, the board
 * without that pawn and the pawn alone, so that the arrow stays still.
 * `told`: each picture of the last board, and its picture once the video shows
 * the result (TOLD_FACES).
 * @type {{ plain: string[], gone: string[], calm: string[], loose: Map<object, Map<string, { behind: string, pawn: string }>>, told: Map<string, string> } | { recapture: string } | { stop: string } | null}
 */
const TURN_LOOK = await (async () => {
  if (!REPLAYED) return null;
  if (!pawnArt) {
    return {
      recapture:
        "this game's capture was made before the board's pawn art was kept, so no pawn can glide: the render must capture the game live (one view; direct marks the list so)",
    };
  }
  const lost = TURN_STEPS.findIndex((l) => l.some((s) => !s.from || !s.to));
  if (lost !== -1) {
    const s = TURN_STEPS[lost].find((p) => !p.from || !p.to);
    return {
      stop: `player ${s.player}'s ${s.type} moves on ply ${lost}, and the page shows no such pawn on its cell ${s.from ? "after" : "before"} the move, so it cannot glide: a new capture will not mend it`,
    };
  }
  const page = await newComposePage(browser, portraitPageOptions);
  try {
    for (const p of pawnsOn(0)) {
      const found = seatPawnArt(p.player, p.type);
      if (found.length !== 1) {
        return {
          stop: `the start position shows ${found.length} ${p.type} pawns in player ${p.player}'s colour, not one, so none can glide: a new capture will not mend it`,
        };
      }
      const file = join(WORK, `pawn-${pawnKey(p)}.png`);
      await composePawn(page, found[0].src, file);
      PAWN_FILES.set(pawnKey(p), file);
      const faces = [...FACES, TOLD_FACES].flatMap(
        (on) => on?.get(pawnKey(p)) ?? [],
      );
      for (const face of new Set(faces)) {
        const key = `${pawnKey(p)}-${face}`;
        const faced = join(WORK, `pawn-${key}.png`);
        await composePawn(
          page,
          found[0].src,
          faced,
          faceDrawing(found[0], face),
        );
        PAWN_FILES.set(key, faced);
      }
    }
    const last = REPLAYED.movers.length;
    const routes = [[], ...TURN_STEPS.map((steps) => steps.map((s) => s.way))];
    const pawns = Array.from({ length: last + 1 }, (_, i) => pawnsOn(i));
    const clean = cleanPlan(
      pawns.map((list) => ({ cells: list.map((p) => p.cell) })),
      routes,
    );
    const data = (file) =>
      `data:image/png;base64,${readFileSync(file).toString("base64")}`;
    await page.evaluate(
      loadPictures,
      Object.fromEntries([
        ...boardFrames.map((f, i) => [`board${i}`, data(f)]),
        ...[...PAWN_FILES].map(([key, f]) => [key, data(f)]),
      ]),
    );
    const drawn = (list, i, told) =>
      list.map((p) => ({
        ...p,
        src: i === null ? pawnKey(p) : faceKey(p, i, told),
      }));
    const each = (cells) => [
      ...new Map(cells.map((c) => [c.join(), c])).values(),
    ];
    const save = async (name, board, steps, bare = false) => {
      const { png, far } = await page.evaluate(paintBoard, {
        board,
        steps,
        bare,
      });
      if (far.length > 0) {
        log(
          `WARNING: board ${board}: the page drew ${far.join(", ")} 3 px or more from its spot, so a line of its old face can stay`,
        );
      }
      const file = join(WORK, `board-${name}-${board}.png`);
      writeFileSync(file, Buffer.from(png, "base64"));
      return file;
    };
    const paint = (name, board, what) =>
      save(
        name,
        board,
        boardSteps({
          clean,
          at: cellAt,
          cell: { x: GRID.cellX, y: GRID.cellX },
          pitch: { x: GRID.pitchX, y: GRID.pitchY },
          label: {
            x: LABEL_CORNER.x / clip.width,
            y: LABEL_CORNER.y / clip.height,
          },
          stood: (b) => drawn(pawns[b], null),
          walled: (a, b) =>
            !REPLAYED.states[board].grid
              .accessibleNeighbors(a)
              .some((c) => c.join() === b.join()),
          ...what,
        }),
      );
    const shown = new Set(
      Array.from({ length: last + 1 }, (_, i) => i).filter(
        (i) => i >= START_PLY - 1 && i <= LAST_BOARD,
      ),
    );
    const plain = [];
    const gone = [];
    const arrow = [];
    const calm = [];
    const loose = new Map();
    const told = new Map();
    /*
      Every board as it lands, and then the last one with the result: its
      pictures go to `told`, each by the one it stands for.
    */
    const passes = [
      ...pawns.map((_, i) => ({ i, tells: false })),
      ...(TOLD_FACES ? [{ i: last, tells: true }] : []),
    ];
    for (const { i, tells } of passes) {
      const as = (name) => (tells ? `told-${name}` : name);
      const ways = { cells: clean.cells(i), gaps: clean.gaps(i) };
      const moved = i > 0 && routes[i].length > 0;
      const faces = pawns[i]
        .filter((p) => faceOf(p, i, tells))
        .map((p) => ({ ...p, src: faceKey(p, i, tells), was: pawnKey(p) }));
      if (moved || faces.length > 0) {
        // The capture picture stands for the two pawns of its cell: the last
        // board has none there, and shows the cell as the page draws it, its
        // label too (vet of v-2026-12-25-1, 2026-12-26: a patch of the cell's
        // colour hid the "f" of f1).
        const caught = i === last && CAPTURE_PLACE ? CATCH.cell.join() : null;
        const on = pawns[i].filter((p) => p.cell.join() !== caught);
        const shows = {
          cells: each([...ways.cells, ...(caught ? [CATCH.cell] : [])]),
          gaps: ways.gaps,
          pawns: drawn(on, i, tells),
          faces,
        };
        const arrows = moved ? TURN_STEPS[i - 1].map((s) => stepArrow(s)) : [];
        const still = await paint(as("plain"), i, { ...shows, arrows: [] });
        const landed = moved
          ? await paint(as("arrow"), i, { ...shows, arrows })
          : still;
        if (tells) {
          told.set(plain[i], still).set(arrow[i] ?? boardFrames[i], landed);
        } else {
          plain[i] = still;
          arrow[i] = landed;
        }
        const laughed = EDL.events.some(
          (e) => e.kind === "laugh" && e.ply === i - 1,
        );
        if (!tells && faces.length > 0 && (laughed || i === START_PLY)) {
          calm[i] = await paint("calm", i, {
            ...shows,
            pawns: drawn(on, null),
            faces: [],
            arrows: i === START_PLY ? [] : arrows,
          });
        }
        for (const ev of moved ? EDL.events : []) {
          if (ev.ply !== i - 1 || !SHAKING.includes(ev.kind)) continue;
          const pictures = new Map();
          for (const p of pawnsOnArrows(shows.cells, on)) {
            const term = termOfCell(p.cell);
            const others = on.filter((q) => q !== p);
            // A mouse that laughs is not scared while it does.
            const [alone] = drawn([p], ev.kind === "laugh" ? null : i, tells);
            pictures.set(term, {
              behind: await paint(as(`behind-${term}`), i, {
                ...shows,
                pawns: drawn(others, i, tells),
                arrows,
              }),
              pawn: await save(
                as(`${ev.kind}-${term}`),
                i,
                [pawnStep(alone)],
                true,
              ),
            });
          }
          if (tells) {
            for (const [term, { behind, pawn }] of pictures) {
              const before = loose.get(ev).get(term);
              told.set(before.behind, behind).set(before.pawn, pawn);
            }
          } else {
            loose.set(ev, pictures);
          }
        }
      }
      if (tells) continue;
      const next = TURN_STEPS[i] ?? [];
      if (next.length > 0 && shown.has(i)) {
        const resized = pawnsResized(i);
        const off = [...next.map((s) => s.from), ...resized];
        gone[i] = await paint("gone", i, {
          cells: each([...ways.cells, ...off.map((p) => p.cell)]),
          faces,
          gaps: ways.gaps,
          arrows: [],
          pawns: drawn(
            pawns[i].filter((p) => !off.some((o) => pawnKey(o) === pawnKey(p))),
            i,
          ),
        });
      }
    }
    arrow.forEach((f, i) => {
      // The video opens on this position: its viewer saw no move to it.
      if (f) boardFrames[i] = i === START_PLY ? plain[i] : f;
    });
    return { plain, gone, calm, loose, told };
  } finally {
    await page.close();
  }
})();
const TURN_BOARDS = TURN_LOOK && "plain" in TURN_LOOK ? TURN_LOOK : null;

/**
 * Each path event's walks (edl.mjs "path"), keyed by the event: the hunt
 * whose hunter stands on its cell after the move, its walk in the position
 * after the move, and with `compare` its walk in the position before it.
 * huntPath walks as grid.distance does, so the steps drawn are the counter's.
 */
/**
 * A frame's walks as the page paints them (stage.html paintPath): each
 * line drawn so far, as its dots and its number's disc, placed by
 * shared/domain/walk-animation.ts. playState adds it to every path, so
 * every state the page gets (a shot, a worker's screenshot, a probe)
 * carries it. `crowded`: the whole walks whose number found no clear side
 * (the lint's walk-number-crowded), as { steps, hex }.
 */
const walkPaint = (path) => {
  const crowded = [];
  const lines = path.lines
    .filter((l) => l.alpha > 0 && l.drawn > 0)
    .map((l) => {
      const disc = walkDisc(l, path.cell, path.pawns, path.walls);
      if (disc && !disc.clear) crowded.push({ steps: l.steps, hex: l.hex });
      return {
        hex: l.hex,
        alpha: l.alpha,
        steps: l.steps,
        dots: videoWalkDots(l, path.cell),
        disc: disc && { at: disc.at, radius: disc.radius },
      };
    });
  return {
    paint: {
      lines,
      dotRadius: WALK_DOT_RADIUS,
      rimRadius: WALK_DOT_RIM_RADIUS,
      rimColor: WALK_RIM_COLOR,
      discRing: WALK_DISC_RING,
    },
    crowded,
  };
};
/**
 * A walk (huntPath) as the page draws it: its cells' centres on the board
 * image, with a dot on every cell, over any pawn on it (race-replay.ts
 * videoWalk; Nil, 2026-11-15).
 */
const drawnWalk = (walk) => videoWalk(walk, cellAt);
/**
 * How far into the blocked step a cut walk's line goes, as a part of the
 * step: its last dot stays clear of the wall (a dot's radius is about a
 * sixth of a cell, the wall is at half the step).
 */
const CUT_REACH = 0.25;
/**
 * A walk (drawnWalk, or a line made from one) as it may be drawn on a board
 * whose walls are `grid`'s: whole when the board blocks none of its steps,
 * else cut at the first blocked step, its line ending a little way into
 * that step, towards the wall, with `cut` set (the page draws no number
 * on it: the walk it counted is gone). A walk from an earlier position,
 * drawn after a move put a wall across it (a path's compared walk, an
 * explain's ghost), so shows where the new wall stops it, and never
 * crosses it (Nil, 2026-10-31, the revise of v-2026-10-31-9).
 */
const onBoard = (walk, grid) => {
  const k = firstBlockedStep(grid, walk.cells);
  if (k < 0) return walk;
  const [a, b] = [walk.points[k], walk.points[k + 1]];
  return {
    ...walk,
    cells: walk.cells.slice(0, k + 1),
    points: [
      ...walk.points.slice(0, k + 1),
      { x: a.x + (b.x - a.x) * CUT_REACH, y: a.y + (b.y - a.y) * CUT_REACH },
    ],
    cut: true,
  };
};
/**
 * The opening walks (edl.mjs introPaths), the first mover's first
 * (intro-voice.mjs introOrder puts them in the order they play): each
 * side's hunter to its target in the start position. Where a side hunts more than one pawn, its shortest walk: the
 * number the race counter shows for it. None without a counter (a variant
 * where no side hunts) or when the EDL turns them off.
 */
const INTRO_WALKS =
  EDL?.introPaths &&
  PLAYS_OPENING &&
  REPLAYED?.distances.every((d) => d[1] !== null && d[2] !== null)
    ? (() => {
        const start = REPLAYED.states[START_PLY];
        const first = REPLAYED.movers[START_PLY];
        return [first, first === 1 ? 2 : 1].map((player) => {
          const walks = huntsFor(start.config.variant)
            .filter((h) => h.hunter.player === player)
            .map((h) => huntPath(start.grid, start.pawns, h));
          const walk = walks.reduce((a, b) => (b.length < a.length ? b : a));
          // The name goes over the cat, or under it on the top row or
          // where a pawn stands in the row over it, under the name's width
          // (openingNames; VR1, review 150 N2: a name spans about 1.3 to
          // 1.8 cells).
          const [row, col] = walk[0];
          const nameBelow =
            row === 0 ||
            boardPawns(start.pawns).some(
              (p) => p.cell[0] === row - 1 && Math.abs(p.cell[1] - col) <= 1,
            );
          return { player, ...drawnWalk(walk), nameBelow };
        });
      })()
    : [];
/**
 * The opening's names (Nil, 2026-11-05, C56: "when the paths for each cat
 * are drawn, we can add 'Bot' and 'Human' over their cats"): a side's name
 * shows over its cat as its opening walk starts (or sooner, for its
 * reading time), in its colour, and stays to the first move. NAME_SIZE is the letters' height in cells; a name
 * sits NAME_GAP cells off its cat's cell, and NAME_EDGE in from the board's
 * side. It pops in over NAME_POP_SECONDS, from NAME_POP_PEAK times its size
 * down to its size, and fades over the opening's last NAME_FADE_SECONDS, as
 * the last walk does. It keeps NAME_EDGE in at its peak size: kept in at
 * its rest size only, "Human" at the board's right edge lost its last
 * letter for 2 frames of its pop (vet of v-2026-11-05-8, 2026-11-05).
 */
const NAME_SIZE = 0.42;
const NAME_GAP = 0.06;
const NAME_EDGE = 0.01;
/** A bold letter's width over its height, about (TikTok Sans 900). */
const NAME_LETTER_WIDTH = 0.62;
const NAME_POP_SECONDS = 0.18;
const NAME_POP_PEAK = 1.35;
const NAME_FADE_SECONDS = 0.3;
/** A walk dot's reach from its centre, in cells (a dot is about a sixth). */
const NAME_DOT_RADIUS = 0.17;
/** A pawn's reach from its cell's centre, in cells, for a name's side. */
const NAME_PAWN_RADIUS = 0.42;
/**
 * Each opening walk's name as stage.html paints it (paintNames): its text
 * and colour, and its baseline's centre and letter size as fractions of the
 * board image. `from`: the second of the opening it shows at.
 */
const openingNames = (plan, nameOf, hexOf, buttons) => {
  // What a name keeps off: every opening walk's dots, and the pawns of the
  // start position (render vet N9 on wYcrCoxU, 2026-11-13: the red walk's
  // dots showed between the letters of "Human").
  const dots = plan.flatMap((w) => w.points);
  const pawns = boardPawns(REPLAYED.states[START_PLY].pawns).map((p) =>
    cellAt(p.cell),
  );
  const namesFadeAt = introWalkSeconds(plan) - NAME_FADE_SECONDS;
  // And every walk's number, where walkPaint draws it once the walk is
  // whole (CCK6Pp-O capture lint, 2026-12-08: with each cat next to its own
  // mouse, the number over the target mouse sat under the other side's
  // name, so "Bot" covered the blue 6 and "Human" the red 6).
  const discs = plan
    .map((w) =>
      walkDisc(
        { points: w.points, drawn: 1 },
        GRID.pitchX,
        pawnSpots.get(START_PLY) ?? [],
        wallBoxes(START_PLY),
      ),
    )
    .filter(Boolean);
  const meetsNumber = (paint) =>
    discs.some((d) => {
      const reach = (d.radius + WALK_DISC_RING / 2) / WALK_BOARD_UNITS;
      return nameMeetsDots(paint, [d.at], NAME_LETTER_WIDTH, reach, reach);
    });
  return plan.map((w) => {
    const [row, col] = w.cells[0];
    const size = NAME_SIZE * GRID.pitchY;
    const text = nameOf(w.player);
    const rest = (NAME_LETTER_WIDTH * size * text.length) / 2;
    const half = NAME_POP_PEAK * rest;
    const cat = cellAt([row, col]);
    // Its right end keeps off the apps' buttons where its line meets them.
    const rightAt = (y) =>
      buttons && y > buttons.y0 && y - size < buttons.y1
        ? Math.min(1 - NAME_EDGE, buttons.x0)
        : 1 - NAME_EDGE;
    const fits = (x, y) =>
      x - half >= NAME_EDGE - 1e-9 &&
      x + half <= rightAt(y) + 1e-9 &&
      y - NAME_POP_PEAK * size >= 0;
    const centred = (y) => ({
      x: Math.min(rightAt(y) - half, Math.max(NAME_EDGE + half, cat.x)),
      y,
    });
    const above =
      row > 0 ? centred(GRID.y(row) - NAME_GAP * GRID.pitchY) : null;
    const below = centred(
      GRID.y(row + 1) + NAME_GAP * GRID.pitchY + size * 0.8,
    );
    // Beside it on its own row, so it still reads as that cat's name.
    const besideY = cat.y + size * 0.4;
    const gapX = NAME_GAP * GRID.pitchX;
    const right = { x: GRID.x(col + 1) + gapX + rest, y: besideY };
    const left = { x: GRID.x(col) - gapX - rest, y: besideY };
    const first = w.nameBelow || !above ? below : above;
    const sides = [first, first === below ? above : below, right, left].filter(
      (p) => p && fits(p.x, p.y),
    );
    const paintAt = (p) => ({
      text,
      hex: hexOf(w.player),
      x: p.x,
      y: p.y,
      size,
      peak: NAME_POP_PEAK,
    });
    const free = sides.find(
      (p) =>
        !nameMeetsDots(
          paintAt(p),
          dots,
          NAME_LETTER_WIDTH,
          NAME_DOT_RADIUS * GRID.pitchX,
          NAME_DOT_RADIUS * GRID.pitchY,
        ) &&
        !nameMeetsDots(
          paintAt(p),
          pawns.filter((q) => q.x !== cat.x || q.y !== cat.y),
          NAME_LETTER_WIDTH,
          NAME_PAWN_RADIUS * GRID.pitchX,
          NAME_PAWN_RADIUS * GRID.pitchY,
        ) &&
        !meetsNumber(paintAt(p)),
    );
    // It shows as its walk starts, or sooner where that leaves it less
    // than its reading time before the opening's fade (the second walk's
    // "Bot" was fully shown about 1.2 s of the 1.5 s one word needs: vets
    // of lab-2026-12-06-15 and lab-2026-12-07-23, 2026-12-07).
    const from = Math.max(
      0,
      Math.min(
        w.start,
        namesFadeAt - NAME_POP_SECONDS - readingSeconds({}, text),
      ),
    );
    // No free side: the first side, on a dark plate that hides the dots
    // under it while the name shows (about 2 s).
    return {
      from,
      paint: free ? paintAt(free) : { ...paintAt(first), plate: 2 * rest },
      coversNumber: !free && meetsNumber(paintAt(first)),
    };
  });
};
const PATHS = new Map();
for (const ev of EVENTS.filter((e) => e.kind === "path")) {
  const [row, col] = [
    GRID.rows - Number(ev.cell.slice(1)),
    ev.cell.charCodeAt(0) - "a".charCodeAt(0),
  ];
  const after = REPLAYED.states[ev.ply + 1];
  // Two cats may share a cell (cats do not catch cats): `hunter` says whose.
  const colours = SEAT_COLORS(replay);
  const hunts = huntsFor(after.config.variant).filter((h) => {
    const at = pawnCell(after.pawns, h.hunter.player, h.hunter.type);
    return (
      at &&
      at[0] === row &&
      at[1] === col &&
      (!ev.hunter || colours[h.hunter.player] === ev.hunter)
    );
  });
  const hunt = hunts.length === 1 ? hunts[0] : null;
  if (!hunt) {
    console.error(
      hunts.length > 1
        ? `the path event on ply ${ev.ply} names ${ev.cell}, where both hunters stand after the move: name one with "hunter": "red" or "blue"`
        : `the path event on ply ${ev.ply} names ${ev.cell}, and no ${ev.hunter ? `${ev.hunter} ` : ""}hunter stands there after the move`,
    );
    await browser.close();
    process.exit(2);
  }
  const walk = (state) => drawnWalk(huntPath(state.grid, state.pawns, hunt));
  PATHS.set(ev, {
    player: hunt.hunter.player,
    // A lead path: the hunter's walk before the move, on its own board.
    walks: ev.lead
      ? [walk(REPLAYED.states[ev.ply])]
      : [
          // Drawn after the move, on its board: cut where the move's walls
          // stop it, so its draw time and its ticks are the cut walk's.
          ...(ev.compare
            ? [onBoard(walk(REPLAYED.states[ev.ply]), after.grid)]
            : []),
          walk(after),
        ],
  });
}
/** When a path event's last walk starts to draw: after the compared one. */
const lastWalkFrom = (ev) =>
  ev.compare
    ? walkDrawSeconds(PATHS.get(ev).walks[0].points) + PATH_BEFORE_SECONDS
    : 0;
const pathSeconds = (ev) =>
  lastWalkFrom(ev) +
  walkDrawSeconds(PATHS.get(ev).walks.at(-1).points) +
  ev.holdSeconds +
  WALK_FADE_SECONDS;
/**
 * Each explain event's facts (edl.mjs "explain"), from the game record as
 * the race counter has them: the hunter (the EDL's, or the side whose steps
 * change most), its shortest walk before and after the move with their
 * steps, and the walls the move placed. (No glow on a moved pawn's step:
 * Nil, 2026-10-30, C21: "the yellow highlight for the move arrow doesn't
 * look good. probably unnecessary".)
 */
const EXPLAINS = new Map();
for (const ev of EVENTS.filter((e) => e.kind === "explain" && !e.callback)) {
  if (!RACE_DISTANCES) {
    console.error(
      `the explain on ply ${ev.ply} draws a hunter's walk, and ${replay.state.config.variant} gives a side nothing to hunt`,
    );
    await browser.close();
    process.exit(2);
  }
  const [k0, k1] = [ev.ply, ev.ply + 1];
  const change = (id) =>
    Math.abs(RACE_DISTANCES[k1][id] - RACE_DISTANCES[k0][id]);
  const colours = SEAT_COLORS(replay);
  const red = colours[1] === "red" ? 1 : 2;
  const blue = red === 1 ? 2 : 1;
  // With no hunter named, the side whose steps change most; on a tie, red.
  const player = ev.hunter
    ? ev.hunter === "red"
      ? red
      : blue
    : change(blue) > change(red)
      ? blue
      : red;
  /*
    The walk drawn comes from huntPath and the steps shown from the race
    counter (RACE_DISTANCES): the same BFS today, and a walk that does not
    match its number stops the render (Video Reviewer 1, review 75).
  */
  const walkIn = (state, k) => {
    const walks = huntsFor(state.config.variant)
      .filter((h) => h.hunter.player === player)
      .map((h) => huntPath(state.grid, state.pawns, h));
    if (walks.length === 0) {
      throw new Error(
        `the explain on ply ${ev.ply}: ${colours[player]} hunts nothing in ${state.config.variant}`,
      );
    }
    const walk = walks.reduce((a, b) => (b.length < a.length ? b : a));
    if (walk.length - 1 !== RACE_DISTANCES[k][player]) {
      throw new Error(
        `the explain on ply ${ev.ply}: ${colours[player]}'s walk after ${k} plies has ${walk.length - 1} steps, and the race counter says ${RACE_DISTANCES[k][player]}`,
      );
    }
    return drawnWalk(walk);
  };
  const before = REPLAYED.states[k0];
  const after = REPLAYED.states[k1];
  EXPLAINS.set(ev, {
    player,
    before: walkIn(before, k0),
    after: walkIn(after, k1),
    steps: [RACE_DISTANCES[k0][player], RACE_DISTANCES[k1][player]],
    walls: String(history[ev.ply].notation ?? "")
      .split(".")
      .filter((t) => t.startsWith(">") || t.startsWith("^")),
  });
}
/**
 * `grid` with the wall `term` taken out: the board a callback explain shows
 * while that wall is gone.
 */
const gridWithout = (grid, term) => {
  const gone = wallFromStandardNotation(term, GRID.rows);
  const out = new Grid(grid.width, grid.height, grid.variant);
  for (const w of grid.getWalls()) {
    const same =
      w.orientation === gone.orientation &&
      w.cell[0] === gone.cell[0] &&
      w.cell[1] === gone.cell[1];
    if (!same) out.addWall(w);
  }
  return out;
};
/** The ply whose move placed the wall `term`, or -1. */
const plyOfWall = (term) =>
  history.findIndex((h) =>
    String(h.notation ?? "")
      .split(".")
      .includes(term),
  );
/**
 * The walls of the position after `boardIndex` plies that end at the point
 * `end` (0..1 on the board image), in notation, but `term`.
 */
const wallsEndingAt = (boardIndex, end, term) =>
  REPLAYED.states[boardIndex].grid
    .getWalls()
    .map((w) => wallToStandardNotation(w, GRID.rows))
    .filter((t) => t !== term)
    .filter((t) => {
      const [x1, y1, x2, y2] = wallLine(t);
      return [
        [x1, y1],
        [x2, y2],
      ].some(
        ([x, y]) =>
          Math.abs(x - end[0]) < GRID.pitchX / 10 &&
          Math.abs(y - end[1]) < GRID.pitchY / 10,
      );
    });
/** The distance from point p to the box [x0, y0, x1, y1], in cells. */
const boxDistance = (p, [x0, y0, x1, y1]) =>
  Math.hypot(
    Math.max(x0 - p.x, 0, p.x - x1) / GRID.pitchX,
    Math.max(y0 - p.y, 0, p.y - y1) / GRID.pitchY,
  );

/**
 * Each callback explain's facts (edl.mjs "explain" with `callback`): the
 * hunter, its walk on the position after the move with the old wall W and
 * without it, and how the frames take W away. The board is a screenshot,
 * so W is covered with the same spot of the screenshot from before W's
 * move (the same capture: the pixels match), its groove and its two
 * joints. A joint where a later wall meets W draws that wall's round end
 * as the page draws a lone wall's end (a half-disc, its tip on the joint's
 * centre): a disc of the wall's own pixels, from one groove further along
 * it. A joint the renderer cannot draw without W (two or more later
 * walls) stops the render (callback-joint), and so does a page mark that
 * the old spot would cover or bring back: a glow of a move's new walls at
 * W's ends, or a move arrow near W (callback-cover).
 */
const CALLBACKS = new Map();
for (const ev of EVENTS.filter((e) => e.kind === "explain" && e.callback)) {
  const term = ev.callback.wall;
  const where = `the callback explain on ply ${ev.ply}`;
  const wallPly = plyOfWall(term);
  if (!RACE_DISTANCES || wallPly < 0 || wallPly >= ev.ply) {
    console.error(
      !RACE_DISTANCES
        ? `${where} draws a hunter's walk, and ${replay.state.config.variant} gives a side nothing to hunt`
        : `${where} names ${term}, and no move before ply ${ev.ply} placed it`,
    );
    await browser.close();
    process.exit(2);
  }
  const board = ev.ply + 1;
  const state = REPLAYED.states[board];
  const without = gridWithout(state.grid, term);
  const hunts = huntsFor(state.config.variant);
  const withSteps = RACE_DISTANCES[board];
  const withoutSteps = raceFromWalks(
    hunts,
    walksOn(hunts, without, state.pawns),
  );
  const colours = SEAT_COLORS(replay);
  const red = colours[1] === "red" ? 1 : 2;
  const blue = red === 1 ? 2 : 1;
  const change = (id) => Math.abs(withSteps[id] - withoutSteps[id]);
  const player = ev.hunter
    ? ev.hunter === "red"
      ? red
      : blue
    : change(blue) > change(red)
      ? blue
      : red;
  const walkOn = (grid) =>
    hunts
      .filter((h) => h.hunter.player === player)
      .map((h) => huntPath(grid, state.pawns, h))
      .reduce((a, b) => (b.length < a.length ? b : a));
  const walks = [walkOn(without), walkOn(state.grid)];
  const steps = [withoutSteps[player], withSteps[player]];
  walks.forEach((w, k) => {
    if (w.length - 1 !== steps[k]) {
      throw new Error(
        `${where}: ${colours[player]}'s walk ${k === 0 ? "without" : "with"} ${term} has ${w.length - 1} steps, and the count says ${steps[k]}`,
      );
    }
  });
  const faults = { joint: [], cover: [] };
  const [x1, y1, x2, y2] = wallLine(term);
  const ends = [
    [x1, y1],
    [x2, y2],
  ];
  const px = { x: 1 / clip.width, y: 1 / clip.height };
  const box = [
    Math.min(x1, x2) - GROOVE.x / 2 - px.x,
    Math.min(y1, y2) - GROOVE.y / 2 - px.y,
    Math.max(x1, x2) + GROOVE.x / 2 + px.x,
    Math.max(y1, y2) + GROOVE.y / 2 + px.y,
  ];
  const caps = [];
  for (const end of ends) {
    const now = wallsEndingAt(board, end, term);
    const then = wallsEndingAt(wallPly, end, term);
    if (now.join() === then.join()) continue;
    if (now.length === 1 && then.length === 0) {
      const [a1, b1, a2, b2] = wallLine(now[0]);
      const far =
        Math.abs(a1 - end[0]) + Math.abs(b1 - end[1]) <
        Math.abs(a2 - end[0]) + Math.abs(b2 - end[1])
          ? [a2, b2]
          : [a1, b1];
      const horizontal = b1 === b2;
      const u = [Math.sign(far[0] - end[0]), Math.sign(far[1] - end[1])];
      // The joint's half-length along the wall; its thickness across.
      const along = horizontal ? GROOVE.x : GROOVE.y;
      const r = horizontal
        ? (GROOVE.y * clip.height) / 2
        : (GROOVE.x * clip.width) / 2;
      caps.push({
        cx: end[0] + (u[0] * along) / 2,
        cy: end[1] + (u[1] * along) / 2,
        rx: r / clip.width,
        ry: r / clip.height,
        dx: -u[0] * along,
        dy: -u[1] * along,
      });
    } else {
      faults.joint.push(
        `${where}: ${term} meets ${now.join(" ")} at one end, and ${now.filter((t) => !then.includes(t)).join(" ")} came after ply ${wallPly}; the video cannot draw that joint without ${term}: pick another wall or ply`,
      );
    }
  }
  // The page's marks of the two boards' last moves: the glow on a move's
  // new walls, and the arrow of each pawn it moved.
  for (const k of [wallPly - 1, ev.ply]) {
    if (k < 0) continue;
    const terms = String(history[k].notation ?? "").split(".");
    const glowing = terms.filter(
      (t) =>
        (t.startsWith(">") || t.startsWith("^")) &&
        t !== term &&
        ends.some((end) => wallsEndingAt(k + 1, end, term).includes(t)),
    );
    if (glowing.length > 0) {
      faults.cover.push(
        `${where}: ply ${k} placed ${glowing.join(" ")} at an end of ${term}, and the page's glow on it differs between the two screenshots`,
      );
    }
    // The page's arrow of each pawn the move moved (page-arrows.mjs). The
    // corner is picked on the grid after the move, as the board does: a
    // diagonal 2-step move uses both actions of the turn, so no wall is
    // placed in that turn and the grids before and after it are the same.
    for (const p of pageArrows(
      REPLAYED.states[k],
      REPLAYED.states[k + 1],
      replay.state.config.variant,
    )) {
      const near = p.routes.some((route) =>
        routeNear(route, cellAt, (pt) => boxDistance(pt, box)),
      );
      if (near) {
        faults.cover.push(
          `${where}: the page's arrow for ply ${k}'s ${p.type} passes ${term}, and the old spot would cover or bring it back`,
        );
      }
    }
  }
  CALLBACKS.set(ev, {
    board,
    player,
    term,
    wallPly,
    without,
    walks: walks.map((w) => drawnWalk(w)),
    steps,
    // Both sides' counts without the wall: the counter shows them while
    // the wall is gone, so the frame never says two things.
    withoutSteps,
    erase: { wall: term, oldBoard: wallPly, box, caps },
    faults,
  });
}
// The strip's values (edl.mjs evalStrip) are one a position of this game.
if (EDL?.evalStrip && EDL.evalStrip.length !== history.length + 1) {
  console.error(
    `evalStrip lists ${EDL.evalStrip.length} values, and the game's ${history.length} moves have ${history.length + 1} positions`,
  );
  await browser.close();
  process.exit(2);
}
// A plant glows a wall its own move places.
for (const ev of EVENTS.filter((e) => e.kind === "plant")) {
  if (plyOfWall(ev.wall) !== ev.ply) {
    console.error(
      `the plant on ply ${ev.ply} names ${ev.wall}, which that ply's move (${history[ev.ply]?.notation}) does not place`,
    );
    await browser.close();
    process.exit(2);
  }
}
/**
 * The walls a frame shows of the position after `boardIndex` plies: with a
 * callback's wall fully taken away (`erase.a` 1), all but that one.
 */
const gridShown = (boardIndex, erase) => {
  if (!(erase && erase.a >= 1)) return REPLAYED.states[boardIndex].grid;
  const c = [...CALLBACKS.values()].find(
    (x) => x.erase.wall === erase.wall && x.board === boardIndex,
  );
  if (!c) {
    throw new Error(
      `a frame takes ${erase.wall} away on board ${boardIndex}, which no callback shows`,
    );
  }
  return c.without;
};
if (EDL && !RACE_DISTANCES && EVENTS.some((e) => e.kind === "race")) {
  console.error(
    `the EDL flashes the race counter, but ${replay.state.config.variant} gives a side nothing to hunt, so the video shows no counter`,
  );
  await browser.close();
  process.exit(2);
}

/**
 * The facts each overlay event reads from the game (overlays.mjs), keyed by
 * the event, so a render that cannot draw one stops before any frame:
 *   compare  the player whose steps rose most with the move: before, after.
 *   sequence the clip's frames as file URLs, checked against the hashes the
 *            registry pins (overlay-clips.mjs loadClip), and its fps.
 *   image    the picture as a file URL, checked against the hash the
 *            registry pins.
 *   card     the player whose colour it takes, for a card with a seat.
 *   pawn     for an asset a pawn emotes (overlays.mjs `pawn`): that pawn's
 *            player, and its cell once the ply's move has landed (its ply
 *            holds while it shows, so the pawn stays there).
 */
const OVERLAY_FACTS = new Map();
/**
 * The ending bar's ring (edl.mjs `ring`), by its event: the named pawn's
 * player and its cell on the end board.
 * @type {Map<object, { player: 1 | 2, cell: [number, number] }>}
 */
const BAR_RINGS = new Map();
for (const ev of EVENTS.filter((e) => e.kind === "overlay")) {
  if (ev.ring !== undefined) {
    const pawn = parsePawn(ev.ring);
    const player = SEAT_COLORS(replay)[1] === pawn.seat ? 1 : 2;
    const cell = pawnCell(
      REPLAYED.states[ev.ply + 1].pawns,
      player,
      pawn.piece,
    );
    if (!cell) {
      console.error(
        `ply ${ev.ply}: the bar's ring is on the ${ev.ring}, and ${replay.state.config.variant} gives ${pawn.seat} no ${pawn.piece}`,
      );
      await browser.close();
      process.exit(2);
    }
    BAR_RINGS.set(ev, { player, cell });
  }
  const draw = OVERLAYS[ev.asset].draw;
  if (takesPawn(OVERLAYS[ev.asset])) {
    const pawn = parsePawn(ev.pawn);
    const player = SEAT_COLORS(replay)[1] === pawn.seat ? 1 : 2;
    const cell = pawnCell(
      REPLAYED.states[ev.ply + 1].pawns,
      player,
      pawn.piece,
    );
    if (!cell) {
      console.error(
        `ply ${ev.ply}: the ${ev.asset} overlay is tied to the ${ev.pawn}, and ${replay.state.config.variant} gives ${pawn.seat} no ${pawn.piece}`,
      );
      await browser.close();
      process.exit(2);
    }
    OVERLAY_FACTS.set(ev, { player, cell });
  }
  if (draw === "image") {
    const { file, sha256 } = OVERLAYS[ev.asset].image;
    const path = join(REPO, VISUAL_MEME_DIR, file);
    const got = existsSync(path) ? sha256Of(path) : null;
    if (got !== sha256) {
      console.error(
        `ply ${ev.ply}: the ${ev.asset} overlay's picture ${VISUAL_MEME_DIR}/${file} ${got === null ? "is missing here; copy it from the director's assets/visual-memes and sync the render kit" : `is ${got}, the registry pins ${sha256}`}`,
      );
      await browser.close();
      process.exit(2);
    }
    OVERLAY_FACTS.set(ev, { ...OVERLAY_FACTS.get(ev), src: fileUrl(path) });
  }
  if ((draw === "card" || draw === "redraw") && ev.seat !== undefined) {
    OVERLAY_FACTS.set(ev, {
      player: SEAT_COLORS(replay)[1] === ev.seat ? 1 : 2,
    });
  }
  if (draw === "sequence") {
    try {
      const asset = OVERLAYS[ev.asset];
      const clip = loadClip(ev.asset, asset.sequence, REPO);
      // Added to the pawn's facts, when a pawn emotes it (stupid-stamp).
      OVERLAY_FACTS.set(ev, {
        ...OVERLAY_FACTS.get(ev),
        fps: clip.fps,
        frames: clip.files.map(fileUrl),
        // Its own sound, when the EDL plays it (edl.mjs `audio`).
        audio: ev.audio === "own" ? clip.audio : null,
        // A cover clip's pixels, or a cage's (`around`), for what it
        // hides (placeOverlays).
        ...(asset.form === "cover" || asset.around
          ? {
              coverage: clipCoverage(clip.files, clip.width, clip.height),
              aspect: clip.width / clip.height,
            }
          : {}),
      });
    } catch (err) {
      console.error(`ply ${ev.ply}: ${err.message}`);
      await browser.close();
      process.exit(2);
    }
  }
  if (draw === "compare" && !RACE_DISTANCES) {
    console.error(
      `the ${ev.asset} overlay on ply ${ev.ply} reads the race counter, and ${replay.state.config.variant} shows none`,
    );
    await browser.close();
    process.exit(2);
  }
  if (draw === "compare") {
    const [before, after] = [
      RACE_DISTANCES[ev.ply],
      RACE_DISTANCES[ev.ply + 1],
    ];
    const player = [1, 2]
      .filter((id) => after[id] > before[id])
      .sort((a, b) => after[b] - before[b] - (after[a] - before[a]))[0];
    if (player === undefined) {
      console.error(
        `the path-compare overlay on ply ${ev.ply} compares a walk that grew, and no side's steps rose with that move`,
      );
      await browser.close();
      process.exit(2);
    }
    OVERLAY_FACTS.set(ev, {
      player,
      before: before[player],
      after: after[player],
    });
  }
}

/**
 * The puzzle ending's position (edl.mjs puzzle), or null: the board before
 * the move of its ply, the side to move (that ply's mover), the cell of
 * that side's hunter and its steps to its target (for the one-turn check
 * and the lint), the move's number as wallgame.io's move list shows it (a
 * move is a pair of plies; for the lint and the log only), and the hold's
 * line, which asks the side to move by its colour's name (Nil, 2026-11-22,
 * C80: "it's not clear whose turn it is ... "What would you do as Red?"
 * with Red in red"). The hold marks nothing on the board: no ring, no
 * last-move arrow, no lit walls (Nil, 2026-11-27: "the highlighting on the
 * red cat and on the mouse move are distracting. Just show a normal board
 * without extra effects").
 */
const PUZZLE = (() => {
  const p = EDL?.puzzle;
  if (!p) return null;
  if (!REPLAYED || p.ply >= REPLAYED.movers.length) {
    console.error(`puzzle.ply ${p.ply} is not a move of this game`);
    process.exit(2);
  }
  if (!outcome?.winnerId) {
    console.error(
      "the puzzle plays after the ending, and a game with no winner has none",
    );
    process.exit(2);
  }
  const mover = REPLAYED.movers[p.ply];
  const track = REPLAYED.tracks.find((t) => t.hunter.player === mover);
  if (!track) {
    console.error(
      `the puzzle needs the hunter of the side to move at ply ${p.ply}, and ${replay.state.config.variant} gives player ${mover} none`,
    );
    process.exit(2);
  }
  const colour = SEAT_COLORS(replay)[mover];
  const word = colour[0].toUpperCase() + colour.slice(1);
  return {
    ...p,
    board: p.ply,
    mover,
    piece: track.hunter.type,
    cell: pawnCell(REPLAYED.states[p.ply].pawns, mover, track.hunter.type),
    steps: track.walks[p.ply],
    move: Math.ceil(history[p.ply].index / 2),
    ask: { before: "What would you do as ", word, after: "?" },
    text: `What would you do as ${word}?`,
  };
})();

/**
 * The edge rows of the board where the puzzle's question cannot settle: a
 * pawn stands there (stamp-spot.mjs askEdge). With both, the lint stops
 * (puzzle-ask).
 */
const PUZZLE_ASK_BLOCKED = (() => {
  if (!PUZZLE) return null;
  const rows = boardPawns(REPLAYED.states[PUZZLE.board].pawns).map(
    (p) => p.cell[0],
  );
  return { top: rows.includes(0), bottom: rows.includes(GRID.rows - 1) };
})();

/**
 * The hunter's and the target's cells of the closest hunt at a board, as
 * [row, col]: the race's moment, which an overlay must not hide. None in a
 * variant where nothing hunts.
 */
const closestHunts = new Map();
const closestHuntAt = (boardIndex) => {
  if (!closestHunts.has(boardIndex)) {
    const st = REPLAYED.states[boardIndex];
    const walks = huntsFor(st.config.variant).map((h) =>
      huntPath(st.grid, st.pawns, h),
    );
    const best = walks.reduce(
      (a, w) => (a === null || w.length < a.length ? w : a),
      null,
    );
    closestHunts.set(boardIndex, best ? [best[0], best.at(-1)] : []);
  }
  return closestHunts.get(boardIndex);
};

/**
 * The variant's goal in one line, from the rules guide's own sentence
 * (shared/domain/variant-rules.ts), for the daily VS card. Null when the
 * variant has no rules guide.
 */
/**
 * The rules in one line, for a viewer who does not know the game (Nil and
 * Wall Game Director, 2026-10-28): the head row shows it through the opening,
 * to the first move, where the goal sentence (variant-rules.ts GOAL_SENTENCES) was, which
 * it contains. Keyed by the variant's captureKind, as GOAL_SENTENCES is. Each
 * side has a cat AND a mouse, so the line says which hunts which.
 */
const RULES_LINES = {
  // A viewer plays neither side, so "your cat" would not say whose.
  "cat-captures-mouse":
    "each cat hunts the other mouse · walls block · first catch wins",
  "reach-home": "each cat races home · walls block · first home wins",
  "animal-cycle": "each animal hunts the next · walls block · first catch wins",
};
/**
 * What the race counter counts, under its VS: cells to walk (the grid
 * distance), not turns, since a turn can hold more than one action.
 */
const RACE_LABELS = {
  "cat-captures-mouse": "STEPS TO CATCH",
  "reach-home": "STEPS HOME",
  "animal-cycle": "STEPS TO CATCH",
};
const RULES_VARIANT = helpVariantFor(replay.state.config.variant);
/** The variant's captureKind; null for one with no rules guide (Survival). */
const CAPTURE_KIND = RULES_VARIANT
  ? helpRulesFor(RULES_VARIANT).captureKind
  : null;
/** The head row's line during the opening (stage.html #goal). */
const GOAL_LINE = EDL && CAPTURE_KIND ? RULES_LINES[CAPTURE_KIND] : null;
if (
  CAPTURE_KIND &&
  (!Object.hasOwn(RULES_LINES, CAPTURE_KIND) ||
    !Object.hasOwn(RACE_LABELS, CAPTURE_KIND))
) {
  // A new kind in variant-rules.ts needs its words here, not a blank.
  console.error(
    `captureKind ${CAPTURE_KIND} has no rules line or race label (RULES_LINES, RACE_LABELS)`,
  );
  await browser.close();
  process.exit(2);
}
const RACE_LABEL = CAPTURE_KIND ? RACE_LABELS[CAPTURE_KIND] : "STEPS";

/**
 * The 9:16 frame of the wallz look (LOOK in edl.mjs; Nil, 2026-11-05, C58).
 * The caption, the head row and the board stack up from the strip on the
 * floor; the stage then sizes the board to what is left (window.__fitWallz),
 * so --board here is only a first guess. LOOK.side keeps SHAKE_ROOM for the
 * shakes. A --head-gap of 21 px gives 24 px between the drawn boxes (the
 * boxes add 3 px of inner space); it was 37 px (40 px, Director,
 * 2026-10-29) when the board had room to give.
 */
const SHAKE_ROOM = 16;
if (LOOK.side < SHAKE_ROOM) {
  throw new Error(`LOOK.side ${LOOK.side} px leaves no room for the shakes`);
}
const WALLZ_LAYOUT = {
  width: DAILY_FRAME.w,
  height: DAILY_FRAME.h,
  vars: {
    ...frameVars(DAILY_FRAME.h, DAILY_FRAME.w - 2 * LOOK.side, 0),
    "--caption-size": "56px",
    "--caption-gap": "36px",
    "--head-gap": "21px",
    "--shake-room": `${SHAKE_ROOM}px`,
    "--look-top": `${LOOK.top}px`,
    "--look-side": `${LOOK.side}px`,
    "--look-text": `${TEXT_AREA.x}px`,
    "--look-floor": `${LOOK.floor}px`,
    "--text-w": `${TEXT_AREA.w}px`,
    "--strip-w": `${STRIP_AREA.w}px`,
  },
};

/**
 * The camera scale at `t` seconds into a punch-in to `scale` that holds for
 * `hold`. It drifts in a little during the hold, so the frame never freezes.
 */
const ZOOM_DRIFT = 0.04;
const zoomAt = (t, scale, hold) => {
  if (t < ZOOM_IN) return 1 + (scale - 1) * easeOut(t / ZOOM_IN);
  if (t < ZOOM_IN + hold) return scale + (ZOOM_DRIFT * (t - ZOOM_IN)) / hold;
  const back = Math.min(1, (t - ZOOM_IN - hold) / ZOOM_OUT);
  return scale + ZOOM_DRIFT - (scale + ZOOM_DRIFT - 1) * easeInOut(back);
};

function sha256Of(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/**
 * The contact sheet of a daily render: its stills side by side, each labelled
 * with its ply, its event and its sound, written next to the mp4 as
 * <name>-sheet.png. It comes from the same capture as the video, so it costs
 * the game no view, and the director checks it before Nil sees anything.
 *
 * The labels are laid out by the browser, not drawn by ffmpeg: the ffmpeg on
 * some boxes has no drawtext.
 */
const SHEET_TILE_WIDTH = 360;
const writeContactSheet = async (stills, out) => {
  if (stills.length === 0) return null;
  const png = out.replace(/(\.mp4)?$/, "-sheet.png");
  const tiles = stills.map((st) => ({
    src: `data:image/png;base64,${readFileSync(st.file).toString("base64")}`,
    label: `ply ${st.ply} (move ${siteMove(st.ply)}) - ${st.kind}${st.sound ? ` - ${st.sound}` : ""}${st.place ? ` - ${placeName(st.place)}` : ""} - ${st.at.toFixed(1)}s`,
  }));
  const page = await browser.newPage({
    viewport: { width: 400, height: 400 },
    deviceScaleFactor: 1,
  });
  await page.setContent(
    `<body style="margin:0;background:#111;font:600 16px sans-serif;color:#eee">
       <div id="g" style="display:grid;gap:12px;padding:12px;
         grid-template-columns:repeat(${Math.min(4, tiles.length)},${SHEET_TILE_WIDTH}px)"></div>
     </body>`,
  );
  await page.evaluate((list) => {
    for (const t of list) {
      const cell = document.createElement("div");
      const img = document.createElement("img");
      img.src = t.src;
      img.style.width = "100%";
      img.style.display = "block";
      const cap = document.createElement("div");
      cap.textContent = t.label;
      cap.style.padding = "6px 2px";
      cell.append(img, cap);
      document.getElementById("g").append(cell);
    }
  }, tiles);
  await page.evaluate(() =>
    Promise.all([...document.images].map((i) => i.decode())),
  );
  await onceMore(basename(png), () =>
    page.screenshot({ path: png, fullPage: true }),
  );
  await page.close();
  return {
    png,
    sha256: sha256Of(png),
    stills: stills.map(({ ply, kind, sound, place }) => ({
      ply,
      kind,
      sound,
      place: place ? { where: place.where, small: place.scale < 1 } : null,
    })),
  };
};

/**
 * Compose, mix, encode and verify one style from the board captures above.
 * Returns what the RESULT line reports.
 */
const renderStyle = async (styleName) => {
  const composeStarted = Date.now();
  const wallz = STYLES[styleName].look === "wallz";
  const style = wallz
    ? { ...STYLES[styleName], ending: EDL.ending }
    : STYLES[styleName];
  const pace = PACE_OVERRIDE ? Number(PACE_OVERRIDE) : style.secondsPerMove;
  /**
   * Seconds per move at a ply: the EDL's pace where it sets one (daily),
   * rounded to whole frames, so a move lasts the same inside an overlay
   * (which splits it into single frames) as outside it.
   */
  const paceAt = (plyIndex) =>
    Math.round(
      ((wallz &&
        EDL.pace.find((r) => r.fromPly <= plyIndex && plyIndex <= r.toPly)
          ?.secondsPerMove) ||
        pace) * FPS,
    ) / FPS;
  /** The fastForward range (edl.mjs) that holds a ply, or undefined. */
  const fastRangeOf = (plyIndex) =>
    wallz
      ? EDL.pace.find(
          (r) => r.fastForward && r.fromPly <= plyIndex && plyIndex <= r.toPly,
        )
      : undefined;
  /** The speed tag over the position a fast move led to, or null. */
  const fastForwardAt = (boardIndex) => {
    const r = fastRangeOf(boardIndex - 1);
    return r ? fastForwardTag(r.secondsPerMove) : null;
  };
  const layout = wallz ? WALLZ_LAYOUT : LAYOUT;
  const sounds = soundsFor(styleName);
  const out = outFor(styleName);
  const work = join(WORK, styleName);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  log(
    `style ${styleName}: ${layout.width}x${layout.height}, ${pace}s per move` +
      (wallz
        ? `, ${EVENTS.length} EDL events, ending ${EDL.ending}, finish word ${FINISH_WORD ?? "(none)"}`
        : ""),
  );

  /**
   * The stage as every frame needs it: the layout's size and variables, the
   * fonts in, and the daily board fitted. The main page and each shoot
   * worker open it this same way, so they paint a state the same way.
   * Returns the page and the daily board's size (null in the current look).
   */
  const seatColors = wallz ? SEAT_COLORS(replay) : null;
  /** The seats as the daily look orders them: red on the left, blue on the right. */
  const [redSeat, blueSeat] = seatColors?.[1] === "blue" ? [2, 1] : [1, 2];
  /**
   * The name the daily look shows for a player, wherever it shows one: the
   * strip, an overlay's {red}/{blue}, the ending (edl.mjs dailySeatNames:
   * "Bot" or "Bro"; two bots "Red Bot" and "Blue Bot", two humans "Red" and "Blue").
   */
  const seatOf = (id) => {
    const seat = apiPlayers.find((p) => p.playerId === id);
    // A seat missing from the game's players is a data fault: stop, never
    // name it "Bro" by default (VR1, review 79).
    if (!seat) throw new Error(`seat ${id} is not in the game's players`);
    return seat;
  };
  // A list can name bro's seat (edl.mjs bro).
  const dailyNames = dailySeatNames(
    { red: seatOf(redSeat), blue: seatOf(blueSeat) },
    EDL?.bro ?? null,
  );
  const dailyName = (id) => (id === redSeat ? dailyNames.red : dailyNames.blue);
  /**
   * A side as a frame of this look carries it. In the daily look its name
   * is the daily one, so a seat's own name (a member's account, a guest's)
   * never enters the stage, not even under a hidden plate (name-mask.mjs).
   */
  const filmedSide = (id) =>
    wallz ? { ...side(id), name: dailyName(id) } : side(id);
  /**
   * The opening's walks in the order they play, each with its times
   * (intro-voice.mjs). A "vs" line that names the other side first stops
   * the render: the voice would say one side over the other side's walk.
   */
  const planIntro = () => {
    if (INTRO_WALKS.length === 0) return [];
    const walkOf = (id) => INTRO_WALKS.find((w) => w.player === id);
    const order = introOrder(...INTRO_WALKS.map((w) => w.player), dailyName);
    const walks = order.map(walkOf);
    const names = order.map(dailyName);
    const lines = NARRATION.filter((line) => line.ply === "vs").sort(
      (a, b) => (a.offset ?? 0) - (b.offset ?? 0),
    );
    // Only the first line that names a side: a later one may name either.
    const naming = lines.find((line) => firstNamed(line.text, names) !== null);
    if (naming && firstNamed(naming.text, names) === 1) {
      fault(
        "intro-order",
        null,
        `the "vs" line "${naming.text}" names ${names[1]} first, but the opening draws ${names[0]}'s path first: name ${names[0]} first`,
      );
    }
    const timed = (plan) => walks.map((w, k) => ({ ...w, ...plan[k] }));
    for (const line of lines) {
      const file = speechFile(narrationKey(line, EDL?.narrator));
      if (!NARRATION_DIR || !existsSync(file)) continue;
      const words = sideWords(line.text, names, readFileSync(file));
      if (!words) continue;
      log(
        `intro voice: ${names[0]} to ${words.firstEnd.toFixed(2)} s, ${names[1]} ${words.second.toFixed(2)}-${words.secondEnd.toFixed(2)} s of the "vs" line`,
      );
      if (words.guessed) {
        fault(
          "intro-voice",
          null,
          `the speech of "${line.text}" has no pause between the two sides, so the second path's start is only an estimate: look whether it starts with "${names[1]}"`,
        );
      }
      return timed(
        voicedWalkPlan(walks, words, {
          from: line.offset ?? 0,
          nameSeconds:
            NAME_POP_SECONDS + readingSeconds({}, names[1]) + NAME_FADE_SECONDS,
        }),
      );
    }
    return timed(introWalkPlan(walks));
  };
  /** The strip under the daily board (stage.html #strip). */
  const strip = wallz;
  const openStage = async (owner) => {
    const page = await owner.newPage({
      viewport: { width: layout.width, height: layout.height },
      deviceScaleFactor: 1,
    });
    await page.goto(`file://${join(HERE, "stage.html")}`, {
      waitUntil: "load",
    });
    await page.evaluate((vars) => {
      for (const [k, v] of Object.entries(vars)) {
        document.documentElement.style.setProperty(k, v);
      }
    }, layout.vars);
    // The text timings it paints with (overlays.mjs TEXT_TIMING).
    await page.evaluate((t) => {
      window.__TEXT_TIMING = t;
    }, TEXT_TIMING);
    /*
      The VS names are fitted by measuring them, and a measurement taken while
      a font still loads is wrong, so no frame is taken before the fonts are in.
    */
    await page.evaluate(() => document.fonts.ready);
    /** The daily look's board, sized by the stage to what the safe area leaves. */
    const board = wallz
      ? await page.evaluate((a) => window.__fitWallz(a), {
          // The caption row keeps the height of the tallest beat. The
          // puzzle's question is on the board, not in this row (C92).
          captions: CAPTIONS,
          hud: Boolean(RACE_DISTANCES || GOAL_LINE),
          goal: GOAL_LINE,
          raceLabel: RACE_LABEL,
          credit: CREDIT_LINES,
          strip,
          cta: EDL?.cta ?? null,
          // The badge fits the puzzle's call to action too, which it shows
          // on the puzzle's hold.
          holdCta: PUZZLE?.cta ?? null,
          evalStrip: Boolean(EDL?.evalStrip),
          ending: style.ending,
          // The widest speed tag, for the counter's middle (stage.html).
          fastForward:
            (EDL?.pace ?? [])
              .filter((r) => r.fastForward)
              .map((r) => fastForwardTag(r.secondsPerMove))
              .reduce((a, b) => (b.length > a.length ? b : a), "") || null,
        })
      : null;
    return { page, board };
  };
  const { page: stage, board: dailyBoard } = await openStage(browser);
  if (wallz) log(`daily board ${dailyBoard}px, inside the safe area`);

  /**
   * Published by stage.html: each ending's length, hold, impact second and
   * white flash.
   */
  const endingTimings = await stage.evaluate(() => window.__ENDINGS);
  /** A stamp's length from its landing: punch, reading time, fade. */
  const stampSeconds = (text) =>
    Math.max(
      STAMP_SECONDS,
      TEXT_TIMING.stampPunch + readingSeconds({}, text) + TEXT_TIMING.stampFade,
    );

  /** Published by stage.html, so the sting can be aligned to the visual punch. */
  const vsPunchFraction = await stage.evaluate(
    () => window.__VS_PUNCH_FRACTION,
  );

  /**
   * The timeline, with the exact seconds and semantic range for each image.
   * Encoding later converts every duration to an integer 30 fps frame count.
   * `elapsed` is where the next image starts, and every sound cue is taken
   * from it, so the soundtrack follows the picture by construction.
   */
  const timeline = [];
  const cues = [];
  let elapsed = 0;
  /**
   * The list's faults that composing finds (R1, Wall Game Director,
   * 2026-10-29: "report EVERY fault at once, with ply and second"): its
   * kind (edl.mjs LINT_KINDS), the 0-based ply (null for the whole video),
   * the video second, whether it stops a render, and a one-line message.
   * Composing goes on past each one; before the shoot pass a render stops
   * on those that stop it and names them all, and --lint reports them all.
   * A kind that is a note (the renderer changed something on its own) goes
   * to `notes` instead.
   */
  const faults = [];
  const notes = [];
  const fault = (kind, ply, message, at = elapsed) => {
    const how = LINT_KINDS[kind];
    if (!how) throw new Error(`${kind} is not in edl.mjs LINT_KINDS`);
    const item = {
      kind,
      ply: ply ?? null,
      at: Number(at.toFixed(2)),
      message: message.replace(/\s*\n\s*/g, "; "),
    };
    if (how === "note") notes.push(item);
    else faults.push({ ...item, stops: how === "stops" });
  };
  /*
    The end beat says how the game ended, as the record does (Wall Game
    Director, 2026-11-01, C42): the resign card only on a resigned game, on
    its last ply; WASTED or YOU DIED (a catch) never on one.
  */
  for (const ev of EVENTS.filter((e) => e.kind === "overlay")) {
    const card = OVERLAYS[ev.asset]?.card;
    if (card === "resign-flag" && outcome?.reason !== "resignation") {
      fault(
        "end-reason",
        ev.ply,
        `the resign card on ply ${ev.ply}, but the record says the game ended by ${outcome?.reason ?? "no result"}`,
        0,
      );
    } else if (card === "resign-flag" && ev.ply !== history.length - 1) {
      fault(
        "end-reason",
        ev.ply,
        `the resign card on ply ${ev.ply}: it goes on the last ply, ${history.length - 1}`,
        0,
      );
    } else if (
      DEATH_CARDS.includes(card) &&
      card !== "resign-flag" &&
      outcome?.reason === "resignation"
    ) {
      fault(
        "end-reason",
        ev.ply,
        `the ${ev.asset} card on ply ${ev.ply} says somebody was caught, but the game ended by resignation: use resign-flag`,
        0,
      );
    }
  }
  /*
    Two seats never show one cat (Nil, 2026-12-07, C96: "always make the cat
    and mouse avatars different for the two players"; a mouse has one drawing
    since 2027), and a list never changes the cat that a site bot wears: a lab
    game's cats are the bot config's, so the list may set both (edl.mjs skins).
  */
  if (
    EDL &&
    [1, 2].every((id) => pawnCell(REPLAYED.states[0].pawns, id, "cat"))
  ) {
    const seats = SEATS_BY_COLOR(replay);
    const cats = seatCats(seats, EDL);
    for (const seat of SKIN_SEATS) {
      const id = seats[seat].playerId;
      const own = seats[seat].appearance?.botCoat;
      const set = EDL.skins?.[seat]?.cat;
      if (dailyName(id) === "Bro" && set && set !== "default") {
        fault(
          "skins-human",
          null,
          `skins.${seat}.cat is ${set}, but the video calls ${seat} "Bro", and bro has the plain cat: drop the pick, or give it to the other seat`,
          0,
        );
      }
      if (!isLabGame(GAME_ID) && set && own && own !== set) {
        fault(
          "skins-own",
          null,
          `skins.${seat}.cat is ${set}, but ${logName(id)} wears its own cat, ${own}: change the other seat`,
          0,
        );
      }
      const cat = cats[seat];
      // What the board drew must be that cat: a site change that moved the
      // field (openGamePage) stops here, not in a finished video.
      const drawn = (pawnArt ?? []).find(
        (a) => a.type === "cat" && a.color === seat,
      );
      if (drawn && (drawn.coat ?? "default") !== cat) {
        fault(
          "skins-drawn",
          null,
          `${seat}'s cat should be ${cat}, but the page drew ${drawn.coat ?? "default"}: the site changed where a cat's coat comes from`,
          0,
        );
      }
    }
    if (cats.red === cats.blue) {
      fault(
        "skins-shared",
        null,
        `both seats show the ${cats.red} cat: pick another with skins.<seat>.cat in the list, for the bot's seat when the other is a human (Nil, 2026-12-07, C96)`,
        0,
      );
    }
  }
  // A reactor with no right pawn to show (REACTOR_ART) stops here, before
  // any frame is composed.
  for (const [ev, art] of REACTOR_ART) {
    if ("stop" in art) fault("reactor-pawn", ev.ply, art.stop, 0);
    if ("recapture" in art)
      fault("reactor-capture", ev.ply, `the ${ev.asset}: ${art.recapture}`, 0);
  }
  const siteFaces = REPLAYED ? boardFaces(REPLAYED.states) : [];
  for (const ev of EVENTS.filter(
    (e) => e.kind === "overlay" && OVERLAYS[e.asset].motion === "shock",
  )) {
    const faces = siteFaces[ev.ply + 1];
    const player = seatColors?.[1] === ev.seat ? 1 : 2;
    if (faces && mouseShocked(faces, player)) {
      fault(
        "reactor-scared",
        ev.ply,
        `the ${ev.asset} on ply ${ev.ply} shows ${ev.seat}'s mouse, and that mouse already has its scared face on the board: take another picture, or a ply on which its cat is ${SCARED_STEPS + 1} or more steps away`,
        0,
      );
    }
  }
  /*
    The puzzle's position, as direct prints it: the side to move and its
    hunter's walk. A walk the side covers in one turn is no puzzle (Wall
    Game Director, 2026-11-22): the render stops.
  */
  if (PUZZLE) {
    const who = `${seatColors[PUZZLE.mover]} ${PUZZLE.piece}`;
    const where = termOfCell(PUZZLE.cell);
    if (PUZZLE.steps <= PUZZLE_MIN_STEPS) {
      fault(
        "puzzle-one-turn",
        PUZZLE.ply,
        `the puzzle's ${who} on ${where} is ${PUZZLE.steps} step${PUZZLE.steps === 1 ? "" : "s"} from its target before ply ${PUZZLE.ply}: it catches in one turn (${PUZZLE_MIN_STEPS} steps or fewer), so it is no puzzle; pick another ply`,
        0,
      );
    }
    fault(
      "puzzle-frame",
      PUZZLE.ply,
      `puzzle ${PUZZLE.n}: the position before ply ${PUZZLE.ply} (move ${PUZZLE.move}), ${seatColors[PUZZLE.mover]} to move ("${PUZZLE.text}"); the ${who} on ${where}, ${PUZZLE.steps} steps from its target; a plain board (no ring, no last move)`,
      0,
    );
    if (wallz && PUZZLE_ASK_BLOCKED.top && PUZZLE_ASK_BLOCKED.bottom) {
      fault(
        "puzzle-ask",
        PUZZLE.ply,
        `the puzzle's question has no edge of the board to settle on: pawns stand in the top row and in the bottom row of the position before ply ${PUZZLE.ply}`,
        0,
      );
    }
  }
  /**
   * Queue `sound` for the mix at `at` s. `leadIn` s of silence at the file's
   * start play before `at`, so its first note is on `at` (the finish slot:
   * meme-sounds.mjs LEAD_INS); the timeline still reports `at`.
   */
  const cue = (
    sound,
    role,
    { at = elapsed, event = null, leadIn = 0, cut } = {},
  ) => {
    // A time built from a missing value is NaN, and ffmpeg's mix refuses it
    // with no word on which sound (2026-10-29): stop here and name it.
    if (!Number.isFinite(at) || at < 0) {
      throw new Error(
        `the ${sound.name} sound (${role}) has no valid time: ${at} s. A value its time is built from is missing or wrong`,
      );
    }
    // A site click starts before its time, so its body lands on it
    // (SITE_CLICKS); `hit` is the time the timeline reports.
    const lead =
      leadIn +
      (SITE_CLICKS.has(sound.file)
        ? bodyOnsetSeconds(sound.file) / (sound.rate ?? 1)
        : 0);
    cues.push({
      file: sound.file,
      gain: sound.gain,
      at: Math.max(0, at - lead),
      hit: at,
      rate: sound.rate ?? 1,
      // A meme sound is measured against the rest of the mix (mix-loudness.mjs);
      // so is an overlay clip's own sound, which names itself.
      meme: sound.meme ?? (sound.name in MEME_SOUNDS ? sound.name : null),
      // For RESULT.timeline (timeline-frames.mjs videoTimeline).
      name: sound.name,
      role,
      event,
      ...(sound.ducksOthers ? { ducksOthers: true } : {}),
      ...(cut === undefined ? {} : { cut }),
    });
  };
  /** For RESULT.timeline: the second each move lands, and each event's span. */
  const moveTimes = [];
  /**
   * Seconds between a turn's two landings when a lead zoom's push goes
   * between them, by ply (playLeadZoom); PIECE_GAP for any other turn.
   */
  const zoomGaps = new Map();
  /** Each move's click, which goes to its first piece's landing (turn.mjs). */
  const landCues = new Map();
  const eventSpans = [];
  /**
   * The evaluation strip over the position after `boardIndex` plies, now:
   * red's share of the engine's view (edl.mjs evalStrip, player 1's view
   * from -1 to 1), red on the left; moving from the last position's share
   * as the move lands; `swing` while a blunder or brilliant mark's swing
   * flashes. Null in a video without one.
   */
  const evalStripAt = (boardIndex) => {
    if (!wallz || !EDL?.evalStrip) return null;
    const red = seatColors[1] === "red" ? 1 : 2;
    const blue = red === 1 ? 2 : 1;
    const share = (b) =>
      red === 1 ? (1 + EDL.evalStrip[b]) / 2 : (1 - EDL.evalStrip[b]) / 2;
    const to = share(boardIndex);
    const landed =
      boardIndex > 0
        ? moveTimes.findLast((m) => m.ply === boardIndex - 1)
        : undefined;
    const strip = { left: side(red).hex, right: side(blue).hex };
    if (!landed) return { ...strip, x: to, swing: null };
    const from = share(boardIndex - 1);
    const t = elapsed - landed.at;
    // The swing flashes with the move's "??" or "!!", as it pops.
    const mark = markAt.get(boardIndex - 1);
    const m = mark === undefined ? null : elapsed - mark;
    return {
      ...strip,
      x: from + (to - from) * easeInOut(Math.min(1, t / EVAL_MOVE_SECONDS)),
      swing:
        m !== null && m >= 0 && m < EVAL_FLASH_SECONDS
          ? { from, to, t: m / EVAL_FLASH_SECONDS }
          : null,
    };
  };
  /** When each ply's blunder or brilliant mark started, for the strip. */
  const markAt = new Map();
  /** Whether the strip still moves on the board `boardIndex`. */
  const evalMoving = (boardIndex) => {
    if (!wallz || !EDL?.evalStrip || !(boardIndex > 0)) return false;
    const landed = moveTimes.findLast((m) => m.ply === boardIndex - 1);
    return !!landed && elapsed - landed.at < EVAL_MOVE_SECONDS;
  };
  /** An EDL event has played from `start` to now. */
  const spanOf = (ev, start) =>
    eventSpans.push({
      index: EVENTS.indexOf(ev),
      ply: ev.ply,
      kind: ev.kind,
      start,
      end: elapsed,
    });
  /** The cue of an EDL event's own sound, at `at`. */
  // An event's soundDelay (edl.mjs) starts its sound that much later, or
  // before a lead zoom's landing; its soundSeconds ends its own `sound`, not
  // an overlay clip's.
  const cueEvent = (sound, ev, at = elapsed) =>
    cue(sound, "event", {
      at: at + (ev.soundDelay ?? 0),
      event: EVENTS.indexOf(ev),
      cut: sound.name === ev.sound ? ev.soundSeconds : undefined,
    });
  let shakeGeometryVerdict = "not run (no capture shake in this style)";

  /**
   * Measure the composition WITHOUT putting a frame in the video.
   *
   * Returns the board's bounding box - which is the geometry under test - and
   * writes the frame so a human can look at it too.
   *
   * The box is read with getBoundingClientRect, which includes every transform
   * on every ancestor. That is what makes it the right instrument: the defect it
   * guards against was a scale on a PARENT of the board, and a rect read catches
   * that exactly, to the sub-pixel, with no threshold to argue about.
   */
  const probeGeometry = async (state, tag) => {
    const file = join(work, `probe-${tag}.png`);
    await stage.evaluate(preloadImages, fileUrlsIn([state]));
    await stage.evaluate((s) => window.__stage(s), state);
    const rect = await stage.evaluate(() => {
      const r = document.getElementById("boardWrap").getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    await onceMore(basename(file), () => stage.screenshot({ path: file }));
    return { rect };
  };

  /**
   * The scale factors currently applied to the composition.
   *
   * This is the property that actually broke: the shake used to scale to 1.045
   * and reset to none, so the board settled 4.5% smaller. Comparing the board
   * box BEFORE and AFTER cannot see that - both are the reset state, so both
   * match and the check passes while the defect ships. The only moment the bug
   * exists is DURING the shake, so that is when this is read.
   *
   * Translation leaves the scale at 1, and so does rotation: for a rotation
   * matrix, sqrt(a^2 + b^2) is 1. Any scale shows up here immediately.
   */
  const shakeScaleFactors = () =>
    stage.evaluate(() => {
      const t = getComputedStyle(document.getElementById("play")).transform;
      if (!t || t === "none") return { x: 1, y: 1 };
      const n = t.match(/-?[0-9.e+-]+/g)?.map(Number) ?? [];
      if (n.length < 4) return { x: 1, y: 1 };
      const [a, b, c, d] = n;
      return { x: Math.hypot(a, b), y: Math.hypot(c, d) };
    });

  /**
   * How many pixels differ between two written frames, and by how much at worst.
   *
   * The frames are DECODED to raw rgb first. Comparing the png bytes directly is
   * worthless - two identical images compress to different lengths - and the
   * first version of this did exactly that and reported a sentinel instead of a
   * measurement.
   */
  const pixelResidue = (tagA, tagB) => {
    const raw = (tag) => {
      const path = join(work, `probe-${tag}.raw`);
      ff([
        "-i",
        join(work, `probe-${tag}.png`),
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        path,
      ]);
      return readFileSync(path);
    };
    const a = raw(tagA);
    const b = raw(tagB);
    if (a.length !== b.length) return { differing: null, maxDelta: null };
    let differing = 0;
    let maxDelta = 0;
    for (let i = 0; i < a.length; i += 3) {
      const d =
        Math.abs(a[i] - b[i]) +
        Math.abs(a[i + 1] - b[i + 1]) +
        Math.abs(a[i + 2] - b[i + 2]);
      if (d > 0) {
        differing += 1;
        if (d > maxDelta) maxDelta = d;
      }
    }
    return { differing, maxDelta, pixels: a.length / 3 };
  };

  /**
   * The contact sheet's stills: one frame per EDL event, so the director can
   * check, before anyone watches the video, that each cue lands on the right
   * move and each effect is on the right cell, wall or zoom. `stillNext`
   * marks the next frame shot as the still of an event.
   */
  const stills = [];
  let stillNext = null;
  /**
   * The puzzle's hold, [start, end] in seconds, once it has played: quiet
   * on purpose, so the silence rules leave it out (playPuzzle).
   */
  let puzzleQuiet = null;
  let frameNo = 0;
  /** The video's first frame, which the loop tail ends on. */
  let firstState = null;
  /** Every image to shoot, in order: its stage state and its file (shootAll). */
  const shots = [];
  /*
    Play frames go through emit(), or its overlay and pounce frames miss
    them. shoot() records the image; shootAll() takes the screenshots after
    the whole video is composed. The main page still paints each state, so
    the checks that read the page (the geometry probes, the board box after
    effects) see the frame they follow.
  */
  /**
   * The whole walks whose number found no free side beside its target
   * (stage.html paintPath), once each by ply, colour and steps: the disc
   * then sits off the board's middle, on the walk or by a pawn (Video
   * Reviewer 1, review 84). A note: the page still keeps it off the pawns
   * where it can.
   */
  const crowdedWalks = new Map();
  const shoot = async (state, seconds, meta) => {
    // The name mask: every frame passes here (the cold open, the overlays
    // and the VS card too), and no daily frame carries a human seat's name.
    if (wallz) {
      // The kit's own folder (/home/nilo/nil on the 4090) is no seat's name.
      const shown = shownNames(state, HUMAN_NAMES, [dirname(REPO)]);
      if (shown.length > 0) {
        throw new Error(
          `the name mask: a frame (${meta.kind ?? "?"}, ply ${meta.ply ?? "-"}, ${elapsed.toFixed(2)} s) carries the seat name ${shown.map((n) => JSON.stringify(n)).join(", ")}; a daily frame names a seat only Bot, Bro, Red or Blue. If the list's own text holds the name (a caption, an overlay line), change that text`,
        );
      }
    }
    firstState ??= state;
    const file = join(work, `f-${String(frameNo++).padStart(5, "0")}.png`);
    await stage.evaluate((s) => window.__stage(s), state);
    // The page paints a walk only in play (stage.html), so only a play
    // frame reports one (Video Reviewer 1, review 88).
    const crowded = state.segment === "play" ? (state.path?.crowded ?? []) : [];
    for (const w of crowded) {
      const key = `${meta.ply ?? ""}|${w.hex}|${w.steps}`;
      if (!crowdedWalks.has(key)) {
        crowdedWalks.set(key, { ply: meta.ply ?? null, at: elapsed, ...w });
      }
    }
    // A part of the shoot pass may start here only at a plain position.
    const rest =
      meta.ply !== undefined &&
      isRestShot({ kind: meta.kind, state }, playState(meta.ply + 1));
    if (meta.kind === "move" && !rest) {
      throw new Error(
        `image ${frameNo - 1} is labelled a plain move (ply ${meta.ply}) but its state is not the plain position: an effect must use its own kind`,
      );
    }
    shots.push({ state, file, rest });
    timeline.push({ file, seconds, ...meta });
    if (stillNext) {
      stills.push({ ...stillNext, file, at: elapsed });
      stillNext = null;
    }
    elapsed += seconds;
  };

  /**
   * Whether the head row shows the rules line (GOAL_LINE) in place of the
   * race counter: from the opening's start to the first move, through
   * the opening walks it explains (Wall Game Director, 2026-10-29).
   */
  let goalOn = false;
  /*
    The EDL's overlays (edl.mjs "overlay", overlays.mjs): an overlay opens
    a window as its move lands (openOverlay), and every play
    image while it is live is split into single frames that carry it. A plain
    position under an overlay is not one the encode check can read, so those
    frames are kind "overlay"; an effect's frames keep their own kind.

    Where an overlay goes is known only once its window closes: the frames
    it covered decide it (placeOverlay). The screenshots come after the whole
    video is composed (shootAll), so placeOverlays then writes the place,
    and the fade of the last frames, into the states those frames hold. Until
    then the stage paints an overlay without a place as nothing.
  */
  const boardIndexOf = new Map(boardFrames.map((f, i) => [fileUrl(f), i]));
  // The same positions without the last arrow, and without the pawns that
  // move next (TURN_BOARDS): only the late pass shows them. And with calm
  // mice: the opening.
  for (const files of [
    TURN_BOARDS?.plain,
    TURN_BOARDS?.gone,
    TURN_BOARDS?.calm,
  ]) {
    files?.forEach((f, i) => f && boardIndexOf.set(fileUrl(f), i));
  }
  /** The last board's pictures before the result shows, and after it. */
  const toldUrls = new Map(
    [...(TURN_BOARDS?.told ?? [])].flatMap(([before, after]) =>
      before ? [[fileUrl(before), fileUrl(after)]] : [],
    ),
  );
  for (const [before, after] of toldUrls) {
    const i = boardIndexOf.get(before);
    if (i !== undefined) boardIndexOf.set(after, i);
  }
  const overlayWindows = [];
  /** The overlay on screen now, or null. */
  const liveOverlay = () => {
    const w = overlayWindows.at(-1);
    return w && (w.end === null || elapsed < w.end - 1e-6) ? w : null;
  };
  /** An overlay's line, with the seats' names put in (dailySeatNames). */
  const overlayText = (ev) =>
    (ev.text ?? OVERLAYS[ev.asset].line ?? "")
      .replace("{red}", dailyName(redSeat))
      .replace("{blue}", dailyName(blueSeat))
      // The side that lost (the resign card's "{loser} resigns").
      .replace(
        "{loser}",
        outcome?.winnerId ? dailyName(outcome.winnerId === 1 ? 2 : 1) : "",
      );
  /**
   * Open the overlay `ev` as its move lands. It closes after its seconds;
   * a fast-forward's overlay when the move after its range lands; any of
   * them when the ending starts.
   */
  const openOverlay = (ev) => {
    const live = liveOverlay();
    if (live) {
      fault(
        "overlay-overlap",
        ev.ply,
        `the ${ev.asset} overlay on ply ${ev.ply} opens while the ${live.ev.asset} overlay of ply ${live.ev.ply} still shows; one overlay at a time`,
      );
      closeOverlay();
    }
    const fast = fastRangeOf(ev.ply);
    overlayWindows.push({
      ev,
      asset: OVERLAYS[ev.asset],
      start: elapsed,
      // `seconds` is the time it is fully shown: its pop and fade come on top.
      end:
        ev.seconds === null
          ? null
          : elapsed +
            TEXT_TIMING.overlayPop +
            ev.seconds +
            TEXT_TIMING.overlayFade,
      // The board the move after the fast-forward range leads to.
      closesOnBoard: fast ? fast.toPly + 2 : null,
      // A bar's: the boxes the ending draws, measured (endingBoxes).
      avoid: [],
      place: {},
      frames: [],
    });
    if (ev.sound) cueEvent(meme(ev.sound), ev);
    const own = OVERLAY_FACTS.get(ev)?.audio;
    if (own) {
      // Levelled as a meme sound is, and measured with them (`meme`).
      cueEvent(
        {
          name: clipSoundName(ev.asset),
          meme: clipSoundName(ev.asset),
          file: own.path,
          gain: levelGain(own),
          // The meme sounds still playing under it make way (withDucks).
          ducksOthers: true,
        },
        ev,
      );
    }
  };
  /** A ply's overlays that open as its move lands (the bar is the ending's). */
  const plyOverlays = (plyIndex) =>
    eventsAt(plyIndex).filter(
      (e) => e.kind === "overlay" && e.form !== "bar" && !e.at,
    );
  /** The overlays a ply's explain or trap opens itself (edl.mjs `at`). */
  const timedOverlays = (plyIndex, at) =>
    eventsAt(plyIndex).filter((e) => e.kind === "overlay" && e.at === at);
  /**
   * The landing event a ply's overlays open after, or null: they open as
   * the move lands. A ply with a trap opens them after the last trap's
   * word, so the beat reads word, then face, and the word never stamps
   * over a cut-out (Wall Game Director, 2026-10-29, v-2026-10-29-1 ply 4:
   * "BOXED IN" stamped over the mouse's cut-out for about 1 s). A ply with
   * a death card (overlays.mjs DEATH_CARDS) opens them after its last
   * mark, so the mark reads first and the card closes the beat (Wall Game
   * Director, 2026-11-01, v-2026-11-01-2 ply 63: the skull and YOU DIED
   * opened together). A ply with a plant opens them after its last plant,
   * so the placed walls glow before a face covers the board (Nil,
   * 2026-11-05, C59: "missing a highlight of the placed walls, so it was
   * hard to know what was the move").
   */
  const overlaysOpenAfter = (plyIndex) => {
    const landing = landingEventsAt(plyIndex);
    const trap = landing.findLast((e) => e.kind === "trap");
    if (trap) return trap;
    const deathCard = plyOverlays(plyIndex).some((e) =>
      DEATH_CARDS.includes(OVERLAYS[e.asset].card),
    );
    if (deathCard) return landing.at(-1) ?? null;
    return landing.findLast((e) => e.kind === "plant") ?? null;
  };
  /**
   * Hold the ply until the live overlay closes, when a pawn emotes it
   * (overlays.mjs `pawn`): the next move waits, as it waits for a mark, so
   * the pawn stands still under its tail (Wall Game Director, 2026-10-30,
   * from the preview's ply 10: the scream showed over the next move).
   * Before the ending (`ending`), any overlay with its seconds holds the
   * last ply, because the ending closes it: v-2026-10-30-9 and -10's panel
   * on the winning ply opened after the lead zoom and showed 0 s. `zoom`
   * is the camera the lead zoom left, when it runs into the ending: the
   * hold keeps it, and the ending's flash covers the cut.
   */
  const holdForOverlay = async (
    ply,
    plyIndex,
    { ending = false, zoom = null } = {},
  ) => {
    // The next move's hand counts from the clip's end, so a clip that has
    // just closed still counts.
    const last = ending ? liveOverlay() : overlayWindows.at(-1);
    if (!last || last.end === null) return;
    if (!ending && (last.ev.ply !== plyIndex || !takesPawn(last.asset))) return;
    // Whole frames up to its end: the pop and fade put the end between two
    // frames, and a rounded-down hold cut the you-died card's reading time
    // by half a frame (v-2026-11-01-2 ply 63, once it waited for the skull).
    const rest = holdAfterClip({
      end: last.end,
      now: elapsed,
      least: ending ? 0 : leadLeastSeconds(plyIndex + 1),
      fps: FPS,
    });
    if (rest > 0) {
      await emit(zoom ? playState(ply, { zoom }) : playState(ply), rest, {
        kind: zoom ? "swing-zoom" : "move",
        ply: plyIndex,
      });
    }
  };
  /**
   * Open the overlays of a ply. They wait for one that the ply's explain or
   * trap opened (edl.mjs `at`), so one overlay shows at a time: on the last
   * ply the death card follows the clip of the new walk.
   */
  const openPlyOverlays = async (ply, plyIndex) => {
    const overlays = plyOverlays(plyIndex);
    const live = liveOverlay();
    const timed = live?.ev.at !== undefined && live.ev.ply === plyIndex;
    if (overlays.length > 0 && timed) {
      const rest = live.end === null ? 0 : live.end - elapsed;
      if (rest > 0.5 / FPS) {
        await emit(playState(ply), rest, { kind: "move", ply: plyIndex });
      }
    }
    overlays.forEach(openOverlay);
  };
  /** Close the live overlay now (the ending, or the end of a preview). */
  const closeOverlay = () => {
    const live = liveOverlay();
    if (live) live.end = elapsed;
  };
  /**
   * The overlay a play frame carries, or null: what to draw, from the facts
   * of the board the frame shows. The frame is recorded with its window, so
   * placeOverlays can see what it shows.
   */
  const overlayFrame = (state) => {
    const w = liveOverlay();
    if (!w) return null;
    const b = boardIndexOf.get(state.board);
    if (w.closesOnBoard !== null && b >= w.closesOnBoard) {
      w.end = elapsed;
      return null;
    }
    const facts = OVERLAY_FACTS.get(w.ev);
    const o = {
      draw: w.asset.draw,
      form: w.asset.form,
      t: elapsed - w.start,
      alpha: 1,
      place: w.place,
      ...(w.asset.draw === "toast" || w.asset.draw === "whitebar"
        ? { text: overlayText(w.ev) }
        : {}),
      ...(w.asset.draw === "reactor"
        ? {
            text: overlayText(w.ev),
            // REACTOR_ART has every reactor of the EDL; one with a stop or
            // a recapture never reaches the shoot (reactor-pawn,
            // reactor-capture).
            portrait: REACTOR_ART.get(w.ev)?.url ?? null,
            motion: w.asset.motion ?? null,
          }
        : {}),
      ...(w.asset.draw === "sequence"
        ? {
            src: facts.frames[
              clipFrameIndex(elapsed - w.start, facts.fps, facts.frames.length)
            ],
          }
        : {}),
      // A cut-out cover draws none of its art on a pawn: the stage masks
      // these boxes out of it, and coverHides measures through them.
      ...(w.asset.cutOut
        ? {
            holes: cutOutHoles(
              pawnBoxes(state),
              { x: GRID.pitchX, y: GRID.pitchY },
              state.zoom?.scale ?? 1,
            ),
            feather: CUT_OUT_FEATHER * GRID.pitchX * (state.zoom?.scale ?? 1),
          }
        : {}),
      ...(w.asset.draw === "compare"
        ? {
            hex: side(facts.player).hex,
            label: RACE_LABEL,
            before: facts.before,
            after: facts.after,
          }
        : {}),
      ...(w.asset.draw === "card"
        ? {
            card: w.asset.card,
            text: overlayText(w.ev),
            hex: facts ? side(facts.player).hex : null,
            ...(RESIGN_FLAGS.has(w.ev)
              ? { flags: RESIGN_FLAGS.get(w.ev) }
              : {}),
          }
        : {}),
      ...(w.asset.draw === "image"
        ? {
            src: facts.src,
            crop: w.asset.image.crop,
            pixels: w.asset.image.pixels,
            // A cut-out: its outline as shares of its crop's box.
            outline: w.asset.image.outline
              ? w.asset.image.outline.map(([x, y]) => [
                  x / w.asset.image.pixels[0] / w.asset.image.crop.w -
                    w.asset.image.crop.x / w.asset.image.crop.w,
                  y / w.asset.image.pixels[1] / w.asset.image.crop.h -
                    w.asset.image.crop.y / w.asset.image.crop.h,
                ])
              : null,
            fade: w.asset.image.fade ?? 0,
          }
        : {}),
      ...(w.asset.draw === "redraw"
        ? {
            redraw: w.asset.redraw,
            art: REACTOR_ART.get(w.ev)?.url ?? null,
          }
        : {}),
      // The pointing pawns: the other pawn's art and both seats' colours.
      ...(w.asset.redraw === "pointing"
        ? {
            art2: REACTOR_ART.get(w.ev)?.url2 ?? null,
            hex: side(facts.player).hex,
            hex2: side(REACTOR_ART.get(w.ev).player2).hex,
          }
        : {}),
      // Who emotes it: a ring in the pawn's seat colour, and the tail its
      // place holds (placeNear).
      ...(takesPawn(w.asset) ? { ring: side(facts.player).hex } : {}),
      ...(w.asset.tint ? { tint: w.asset.tint } : {}),
    };
    w.frames.push({ o, state, at: elapsed, image: timeline.length });
    return o;
  };
  /** The box of the cell around a point of the board. */
  const around = (p) => ({
    x0: p.x - GRID.pitchX / 2,
    y0: p.y - GRID.pitchY / 2,
    x1: p.x + GRID.pitchX / 2,
    y1: p.y + GRID.pitchY / 2,
  });
  /** The camera of a frame: its zoom, or a replay ending's own push. */
  const cameraOf = (state) => state.zoom ?? state.ending?.zoom;
  /**
   * Every pawn of a frame, as boxes in the board as the camera shows it,
   * each named by its cell ("pawn on e7"), for the message of an overlay
   * with no free place. Each box is the pawn the page drew (pawnSpots), not
   * its cell's pitch: the pitch holds the wall grooves, half again as wide
   * as the pawn, and a bar refused for a groove has no place on a board
   * with pawns near both edges (2026-10-29). A frame with the capture
   * picture adds its catcher and caught pawn, bigger than the page's
   * (Video Reviewer 1, review 57), each as the box of its art's opaque
   * pixels, as the page's pawns are their drawn box.
   */
  const pawnBoxes = (state) => [
    ...(pawnSpots.get(boardIndexOf.get(state.board)) ?? []).flatMap((p) => {
      const drawn = {
        x0: p.x - p.w / 2,
        y0: p.y - p.h / 2,
        x1: p.x + p.w / 2,
        y1: p.y + p.h / 2,
      };
      const box = boxOnScreen(drawn, cameraOf(state));
      return box ? [{ ...box, what: `pawn on ${drawnPawnCell(p)}` }] : [];
    }),
    ...(state.capture
      ? [
          ...(state.capture.mouseSrc ? [state.capture.mouseArt] : []),
          state.capture.catArt,
        ].flatMap((art) => {
          const box = boxOnScreen(art, cameraOf(state));
          return box
            ? [{ ...box, what: "the capture picture", capture: true }]
            : [];
        })
      : []),
  ];
  /**
   * What a frame shows in play, as boxes in the board as the camera shows
   * it: the cells the last move's pawns left and reached, its walls, the
   * closest hunt's hunter and target, a path's cells, a cell effect's cell
   * and the walls of a trap while it names them.
   */
  const inPlay = (state) => {
    const wallBox = (/** @type {string} */ t) => {
      const [top, left, bottom, right] = termBox(t);
      return {
        x0: GRID.x(left),
        y0: GRID.y(top),
        x1: GRID.x(right),
        y1: GRID.y(bottom),
      };
    };
    const b = boardIndexOf.get(state.board);
    const spots = (i) => pawnSpots.get(i) ?? [];
    const same = (p, q) =>
      Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3;
    const notIn = (list) => (p) => !list.some((q) => same(p, q));
    const pawns =
      b > 0
        ? [
            ...spots(b).filter(notIn(spots(b - 1))),
            ...spots(b - 1).filter(notIn(spots(b))),
          ]
        : [];
    const walls = String(history[b - 1]?.notation ?? "")
      .split(".")
      .filter((t) => t.startsWith(">") || t.startsWith("^"))
      .map(wallBox);
    /** @type {[string, { x0: number, y0: number, x1: number, y1: number }][]} */
    const named = [
      ...pawns.map((p) => ["the move's pawn", around(p)]),
      ...closestHuntAt(b).map((c) => ["the closest hunt", around(cellAt(c))]),
      ...walls.map((w) => ["a new wall", w]),
      ...(state.trap?.terms ?? []).map((t) => [
        "a wall of the trap",
        wallBox(t),
      ]),
      ...(state.path?.lines ?? []).flatMap((l) =>
        l.points.map((p) => ["a path", around(p)]),
      ),
      ...(state.cellFx ? [["an effect", around(state.cellFx.cell)]] : []),
    ];
    return named.flatMap(([what, box]) => {
      const shown = boxOnScreen(box, cameraOf(state));
      // A wall of the move: a tail may cross it (overlays.mjs placeNear).
      return shown
        ? [{ ...shown, what, ...(what === "a new wall" ? { wall: true } : {}) }]
        : [];
    });
  };
  /**
   * The boxes the ending draws over the board now (the main page shows the
   * frame just composed), in the board (0..1): its card, banner, pawn,
   * badge and stamp, where shown.
   */
  const endingBoxes = () =>
    stage.evaluate(() => {
      const wrap = document.getElementById("boardWrap").getBoundingClientRect();
      return ["ggCard", "koBanner", "koPawn", "replayBadge", "stamp"]
        .map((id) => document.getElementById(id))
        .filter((el) => el && !el.classList.contains("hidden"))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            x0: (r.left - wrap.left) / wrap.width,
            y0: (r.top - wrap.top) / wrap.height,
            x1: (r.right - wrap.left) / wrap.width,
            y1: (r.bottom - wrap.top) / wrap.height,
          };
        });
    });

  /**
   * The capture picture's box as the ending's bar avoids it: on an ending
   * frame (from its impact, the board greyed and darkened, the action over)
   * the bar may touch the art up to ENDING_TOUCH_CELLS deep, so a bar has a
   * place beside a caught pawn at the board's edge (8Fro, 2026-10-29: 0.06
   * cell of the mouse's feet). `full` keeps the whole box, for the log.
   * During play, and every other pawn, keeps the strict rule (Wall Game
   * Director, 2026-10-29: "never hide the action" holds until the impact).
   */
  const endingTouch = (box, state) => {
    if (
      !state.ending ||
      state.ending.t < endingTimings[state.ending.kind].impact
    )
      return box;
    const s = cameraOf(state)?.scale ?? 1;
    const dx = ENDING_TOUCH_CELLS * GRID.pitchX * s;
    const dy = ENDING_TOUCH_CELLS * GRID.pitchY * s;
    return {
      ...box,
      x0: box.x0 + dx,
      y0: box.y0 + dy,
      x1: box.x1 - dx,
      y1: box.y1 - dy,
      full: { ...box, cellW: GRID.pitchX * s, cellH: GRID.pitchY * s },
    };
  };
  /**
   * How far a place ({x, y, w, h}) goes into a box ({full}, as endingTouch
   * gives it), in cells as shown: the lesser of its two overlaps, 0 when
   * they are apart.
   */
  const touchDepth = (p, { full: k }) =>
    Math.max(
      0,
      Math.min(
        (Math.min(p.x + p.w, k.x1) - Math.max(p.x, k.x0)) / k.cellW,
        (Math.min(p.y + p.h, k.y1) - Math.max(p.y, k.y0)) / k.cellH,
      ),
    );

  /** A reach in words for the log, or nothing when the art stays in its box. */
  const reachWords = (r) =>
    Object.values(r).some((v) => v > 0.005)
      ? `, its art reaching past its box by ${Object.entries(r)
          .filter(([, v]) => v > 0.005)
          .map(([k, v]) => `${v.toFixed(2)} ${k}`)
          .join(", ")}`
      : "";
  /**
   * How far a clip's art reaches past its box (overlays.mjs Reach), by the
   * scale of the place: the most over every frame of its window, painted
   * at a corner of that scale (the reach is in shares of the box, the same
   * at every corner). A bar's or a panel's art stays in its box.
   */
  const reachOf = async (w) => {
    if (w.asset.form !== "clip") return NO_REACH;
    const reaches = new Map();
    for (const probe of overlayPlaces(w.asset, NO_REACH)) {
      if (reaches.has(probe.scale)) continue;
      const most = { top: 0, right: 0, bottom: 0, left: 0 };
      for (const f of w.frames) {
        const r = await stage.evaluate(
          (st) => {
            window.__stage(st);
            return window.__overlayReach();
          },
          { ...f.state, overlay: { ...f.o, place: probe } },
        );
        for (const side of Object.keys(most)) {
          most[side] = Math.max(most[side], r[side]);
        }
      }
      reaches.set(probe.scale, most);
    }
    return (scale) => reaches.get(scale);
  };

  /** What stops an off-board place, by the stage's room (paintOverlay). */
  const ROOM_WORDS = {
    "no-caption-line": "this look shows no caption line",
    "no-room": "it does not fit between the safe area's top and the head row",
    narrow: "the left margin beside this board is too narrow",
    "no-text-fit": "its words do not fit there",
  };
  /**
   * Whether `w` has room in each off-board place of its asset, as
   * placeOverlay's offRoom: null when it has, else what stops it. The stage
   * paints it there once for each different thing it shows, and every one
   * must fit (the caption's place and the margin are measured in the frame,
   * and the board's size is the video's).
   */
  const offBoardRoom = async (w) => {
    const room = new Map();
    for (const kind of placesOf(w.asset).filter((k) => OFF_BOARD.includes(k))) {
      const place = offBoardPlace(w.asset, kind);
      let stop = null;
      for (const f of distinctFrames(w)) {
        const fit = await stage.evaluate(
          (st) => {
            window.__stage(st);
            return window.__overlayFit;
          },
          { ...f.state, overlay: { ...f.o, place } },
        );
        const why =
          fit.room !== "ok" ? fit.room : fit.fits ? null : "no-text-fit";
        if (why) {
          stop = ROOM_WORDS[why] ?? why;
          break;
        }
      }
      room.set(kind, stop);
    }
    // null is "has room": not a missing kind.
    return (kind) =>
      room.has(kind) ? room.get(kind) : "not one of its places";
  };
  /**
   * One frame of `w` for each different thing it shows, without its time,
   * fade and place (Video Reviewer 1, review 29: a window can show
   * more than one thing, so one frame is not enough).
   */
  const distinctFrames = (w) => {
    const shown = new Map();
    for (const f of w.frames) {
      const key = JSON.stringify({
        ...f.o,
        t: 0,
        alpha: 0,
        place: 0,
        // A clip's frames hold no text: one is enough.
        src: 0,
      });
      if (!shown.has(key)) shown.set(key, f);
    }
    return [...shown.values()];
  };

  /**
   * Once the video is composed: each overlay's place, where it hides nothing
   * in play on any frame it covered (or the render stops), its fade, the
   * fit of its line (or the render stops), its span in RESULT.timeline and
   * its still on the contact sheet.
   */
  /** A cell's size in the board, for a tail (overlays.mjs placeNear). */
  const PITCH = { x: GRID.pitchX, y: GRID.pitchY };
  /**
   * What a cover clip hides (overlays.mjs, form "cover"), or a cage round a
   * pawn (`around`): on each frame it covered, the share of each pawn's box
   * and of each thing in play under its pixels (overlay-clips.mjs
   * coverOver), the clip drawn as the stage draws it: filling the board, or
   * in the cage's box `full`. The worst over COVER_HIDE_SHARE, or null.
   * @param {any} w
   * @param {{ x: number, y: number, w: number, h: number }} [full]
   */
  /** What a cover or a cage hides, in words: "the pawn on c4", "a new wall". */
  const hidWords = (/** @type {string} */ what) =>
    /^(the|an?) /.test(what) ? what : `the ${what}`;
  const coverHides = async (w, full) => {
    const r = await stage.evaluate(() => {
      const b = document.getElementById("boardWrap").getBoundingClientRect();
      return b.width / b.height;
    });
    const facts = OVERLAY_FACTS.get(w.ev);
    /** @param {{ x0: number, y0: number, x1: number, y1: number }} b */
    const inClip = (b) =>
      full ? boardToPlace(b, full) : boardToCover(b, r, facts.aspect);
    const { cols, rows, grids } = facts.coverage;
    let worst = null;
    for (const f of w.frames) {
      const grid =
        grids[clipFrameIndex(f.at - w.start, facts.fps, grids.length)];
      const holes = (f.o.holes ?? []).map(inClip);
      for (const b of [...inPlay(f.state), ...pawnBoxes(f.state)]) {
        const share = coverOver(grid, cols, rows, inClip(b), holes);
        if (share > COVER_HIDE_SHARE && (!worst || share > worst.share)) {
          worst = { share, what: b.what, at: f.at };
        }
      }
    }
    return worst;
  };
  const placeOverlays = async () => {
    /** When each payoff beat the video plays first shows, in order. */
    const payoffsShown = PAYOFFS.flatMap((p) => {
      const landed = moveTimes.findLast((m) => m.ply === p.ply);
      if (!landed) return [];
      return {
        p,
        at: captionShowsAt({
          images: timeline.map(({ seconds }, i) => ({
            seconds,
            caption: shots[i].state.caption,
          })),
          text: p.text,
          landedAt: landed.at,
        }),
      };
    });
    /*
      The payoff is read before payoff2 takes its place (Nil, 2026-12-04,
      C90: a third caption beat), as an overlay's words are.
    */
    if (PAYOFF2) {
      const at = (p) => payoffsShown.find((b) => b.p === p)?.at;
      const [from, to] = [at(PAYOFF), at(PAYOFF2)];
      const read = readingSeconds({}, PAYOFF.text);
      if (
        from !== undefined &&
        to !== undefined &&
        to - from + 0.5 / FPS < read
      ) {
        fault(
          "reading-time",
          PAYOFF.ply,
          `the payoff "${PAYOFF.text}" shows ${(to - from).toFixed(2)} s before payoff2 takes its place, and it needs ${read} s to be read: slow the plies between ${PAYOFF.ply} and ${PAYOFF2.ply} with pace, or move a beat`,
          from,
        );
      }
    }
    for (const w of overlayWindows) {
      const where = `the ${w.ev.asset} overlay on ply ${w.ev.ply}`;
      /*
        Its words stay up long enough to be read (overlays.mjs
        readingSeconds; Nil, 2026-10-28: "goes away before i can read it").
        validateEdl holds `seconds` to that; here the ending, the end of a
        fast-forward or the save may close it sooner. No automatic stretch:
        the director gives it time (Wall Game Director, 2026-10-29).
      */
      const text = w.ev.text ?? w.asset.line;
      const read = readingSeconds(w.asset, text);
      const showsFor = w.end - w.start;
      // Fully shown: after its pop (on a won ending, the bar's white flash
      // if longer) and before its fade.
      const comesIn =
        w.asset.form === "bar" && winnerId !== null
          ? Math.max(TEXT_TIMING.overlayPop, endingTimings[style.ending].flash)
          : TEXT_TIMING.overlayPop;
      const fullFor = showsFor - comesIn - TEXT_TIMING.overlayFade;
      if (fullFor + 0.5 / FPS < read) {
        fault(
          "reading-time",
          w.ev.ply,
          `${where} is fully shown ${fullFor.toFixed(1)} s, and its ${overlayWords(w.asset, text)} words need ${read} s to be read (${READ_BASE_SECONDS} s + ${READ_WORD_SECONDS} s a word): ${w.asset.form === "bar" ? "the ending holds for its bar, so this is a bug" : `open it earlier or slow its plies with pace${w.asset.text === "none" ? "" : ", or use fewer words"}`}`,
          w.start,
        );
      }
      /*
        No overlay hides a pawn on any frame it shows, a fast-forward's and
        the ending's included (Nil, 2026-10-28: "Overlays should never cover
        the pawns"; the ending's bar too, Wall Game Director, 2026-10-29).
        A bar also avoids what the ending draws, and a pawn that the ending
        already hides whole needs no room. Every other overlay also hides
        nothing in play; so does a bar on a replay ending, because the
        replay shows the capture again (Wall Game Director, 2026-10-28).
      */
      const inside = (p, a) =>
        p.x0 >= a.x0 && p.y0 >= a.y0 && p.x1 <= a.x1 && p.y1 <= a.y1;
      // The apps' buttons on the board at rest (overlays.mjs keepsOffButtons).
      const buttons =
        buttonsOnBoard && keepsOffButtons(w.asset, text)
          ? [{ ...buttonsOnBoard, what: "the apps' buttons" }]
          : [];
      const busy =
        w.asset.form === "bar"
          ? [
              ...buttons,
              ...w.avoid.map((b) => ({ ...b, what: "the ending" })),
              ...w.frames.flatMap((f) => [
                ...(style.ending === "replay" ? inPlay(f.state) : []),
                ...pawnBoxes(f.state)
                  .filter((p) => !w.avoid.some((a) => inside(p, a)))
                  .map((p) => (p.capture ? endingTouch(p, f.state) : p)),
              ]),
            ]
          : [
              ...buttons,
              ...w.frames.flatMap((f) => [
                ...inPlay(f.state),
                ...pawnBoxes(f.state),
                // The resign card's own flags (RESIGN_FLAGS): its words keep
                // off them.
                ...(f.o.flags?.boxes ?? []).flatMap((b) => {
                  const box = boxOnScreen(b, f.state.zoom);
                  return box ? [{ ...box, what: b.what }] : [];
                }),
              ]),
            ];
      const reach = await reachOf(w);
      const offRoom = await offBoardRoom(w);
      /*
        A picture a pawn emotes goes nearest that pawn, with a tail that
        points at it (overlays.mjs placeNear; Nil, 2026-10-30, C20). Its
        ply holds while it shows, so the pawn stands still under the tail;
        a zoom on that ply would move it, so the render stops.
      */
      if (w.asset.form === "cover") {
        const hid = await coverHides(w);
        if (hid) {
          fault(
            "overlay-place",
            w.ev.ply,
            `${where} hides ${hidWords(hid.what)} at ${hid.at.toFixed(2)} s: its pixels cover ${Math.round(hid.share * 100)}% of it (at most ${Math.round(COVER_HIDE_SHARE * 100)}%); put it on a ply where nothing in play is under its art, or cut it shorter`,
            hid.at,
          );
          continue;
        }
      }
      const pawnAt = takesPawn(w.asset)
        ? cellAt(OVERLAY_FACTS.get(w.ev).cell)
        : null;
      if (pawnAt && w.frames.some((f) => (f.state.zoom?.scale ?? 1) !== 1)) {
        fault(
          "overlay-pawn",
          w.ev.ply,
          `${where} points at the ${w.ev.pawn}, and a zoom on its ply moves the board under it: put the zoom on another ply`,
          w.start,
        );
        continue;
      }
      // The other pawns' centres, for its tip (overlays.mjs nearFaults).
      // Its ply holds, so they stand still while it shows: one each.
      const others = pawnAt
        ? [
            ...new Map(
              w.frames
                .flatMap((f) => pawnBoxes(f.state))
                .filter((b) => !b.capture)
                .map((b) => [
                  b.what,
                  {
                    x: (b.x0 + b.x1) / 2,
                    y: (b.y0 + b.y1) / 2,
                    what: b.what,
                  },
                ]),
            ).values(),
          ].filter(
            (o) =>
              Math.hypot(
                (o.x - pawnAt.x) / PITCH.x,
                (o.y - pawnAt.y) / PITCH.y,
              ) > 0.5,
          )
        : [];
      const place =
        w.asset.form === "cover"
          ? COVER_PLACE
          : pawnAt && w.asset.around
            ? placeAround(w.asset, pawnAt, PITCH)
            : pawnAt
              ? placeNear(w.asset, busy, reach, pawnAt, others, PITCH, {
                  place: w.ev.place,
                  // Every wall it shows, old and new: it keeps off them first.
                  walls: w.frames.flatMap((f) =>
                    wallBoxes(boardIndexOf.get(f.state.board)).flatMap((b) => {
                      const box = boxOnScreen(b, f.state.zoom);
                      return box ? [box] : [];
                    }),
                  ),
                })
              : placeOverlay(w.asset, busy, reach, offRoom);
      if (!place) {
        // What is under each place, each thing once, and what stops each
        // place off the board: the director moves the overlay to a ply
        // where one place is free.
        const beside = pawnAt && standsBeside(w.asset);
        const under = placesOf(w.asset).flatMap((kind) =>
          kind === "board"
            ? (beside
                ? besidePlaces(w.asset, reach, pawnAt, PITCH)
                : overlayPlaces(w.asset, reach, { middles: !!pawnAt }).filter(
                    (p) => w.ev.place === undefined || p.where === w.ev.place,
                  )
              ).map(
                (p) =>
                  `${placeName(p)}: ${nearFaults(p, pawnAt && w.asset.tail !== false ? tailOf(p.full, pawnAt, PITCH) : null, busy, others, PITCH).join(", ")}`,
              )
            : [`${kind}: ${offRoom(kind)}`],
        );
        fault(
          "overlay-place",
          w.ev.ply,
          `${where} has no free place${beside ? ` next to the ${w.ev.pawn} (a green-screen clip stands beside its pawn, C59)` : ""}${w.ev.place === undefined ? "" : ` at its place ${w.ev.place}`} while it shows (${(w.end - w.start).toFixed(1)} s)${reachWords(reach(1))}${pawnAt && !beside ? `, nor one whose tail to the ${w.ev.pawn} on ${termOfCell(OVERLAY_FACTS.get(w.ev).cell)} is clear and points at it only` : ""}; under each place:\n  ${under.join("\n  ")}`,
          w.start,
        );
        continue;
      }
      /*
        A cage round its pawn has one place: what its bars hide there is
        measured from its pixels, as a cover's is (Director Rewriter,
        2026-11-03: "the bars on no other pawn and no new wall"; C9, its
        own mouse stays in full view in the window).
      */
      if (w.asset.around && place.full) {
        const hid = await coverHides(w, place.full);
        if (hid) {
          fault(
            "overlay-place",
            w.ev.ply,
            `${where} goes round the ${w.ev.pawn} and its bars hide ${hidWords(hid.what)} at ${hid.at.toFixed(2)} s: they cover ${Math.round(hid.share * 100)}% of it (at most ${Math.round(COVER_HIDE_SHARE * 100)}%); put it on a ply where nothing in play is next to the ${w.ev.pawn}`,
            hid.at,
          );
          continue;
        }
      }
      Object.assign(w.place, place);
      if (place.offCell) {
        fault(
          "clip-off-cell",
          w.ev.ply,
          `${where} stands just off the ${w.ev.pawn}'s cell (${placeName(place)}): no place at the cell was free; look at this ply, that it reads as the ${w.ev.pawn}'s`,
          w.start,
        );
      }
      // How far it goes into the capture picture, where endingTouch let it
      // (none from the caption's place, off the board).
      const touch =
        place.full === null
          ? 0
          : Math.max(
              0,
              ...busy.flatMap((b) =>
                b.full ? [touchDepth(place.full, b)] : [],
              ),
            );
      // Where a picture a pawn emotes points, and what it covers.
      const pawnWords = !pawnAt
        ? ""
        : (place.tail
            ? `, its tail to the ${w.ev.pawn}${place.over.length > 0 ? `, under ${place.over.length} wall(s) of the move (no place had a clear tail)` : ""}`
            : `, ${place.where === "around" ? "round" : "beside"} the ${w.ev.pawn}`) +
          (place.onWall
            ? ", over a wall (every free place covers one, or the list named it)"
            : "");
      log(
        `${where}: ${placeName(place)}${pawnWords}${reachWords(reach(place.scale))}${touch > 0 ? `, touches the capture picture ${touch.toFixed(2)} cell (the ending allows ${ENDING_TOUCH_CELLS})` : ""}`,
      );
      /*
        A death card in the caption's place covers the payoff for good: the
        ending follows it. So the payoff must be read before the card opens
        (TIG v-2026-11-22-3's vet: "cardio's over" showed 0.71 s, then the
        wasted band took its place). The ending's bar takes the caption's
        place too (C92), so the same holds before it opens.
      */
      // The payoff beat on screen when the card opens (payoff2 after its ply).
      const shown = payoffsShown.findLast((b) => w.start >= b.at);
      if (
        ((place.where === "caption" && DEATH_CARDS.includes(w.asset.card)) ||
          w.asset.form === "bar") &&
        shown !== undefined
      ) {
        const payoffRead = readingSeconds({}, shown.p.text);
        const payoffFor = w.start - shown.at;
        if (payoffFor + 0.5 / FPS < payoffRead) {
          fault(
            "reading-time",
            w.ev.ply,
            `the payoff "${shown.p.text}" shows ${payoffFor.toFixed(2)} s before ${where} takes the caption's place for good, and it needs ${payoffRead} s to be read: hold the ply longer before the card (a zoom's holdSeconds), or start the payoff on an earlier ply`,
            shown.at,
          );
        }
      }
      for (const f of w.frames) {
        f.o.alpha = Math.max(
          0,
          Math.min(1, (w.end - f.at) / TEXT_TIMING.overlayFade),
        );
      }
      // The opening is no event of the list: the VS still shows it.
      if (!w.ev.opening) {
        eventSpans.push({
          index: EVENTS.indexOf(w.ev),
          ply: w.ev.ply,
          kind: "overlay",
          start: w.start,
          end: w.end,
        });
      }
      /*
        Its lines fit its box (stage.html paintOverlay shrinks one, down to
        a floor): each different thing it shows painted once at its place,
        as the shots will paint it.
      */
      for (const f of distinctFrames(w)) {
        const fit = await stage.evaluate(
          (st) => {
            window.__stage(st);
            return window.__overlayFit;
          },
          { ...f.state, overlay: f.o },
        );
        // An off-board place was measured before it was taken
        // (offBoardRoom), so this is a bug.
        if (fit.room !== "ok") {
          fault(
            "overlay-place",
            w.ev.ply,
            `${where}: in the ${place.where} place, ${ROOM_WORDS[fit.room] ?? fit.room}, after offBoardRoom found room there; this is a bug`,
            w.start,
          );
          break;
        }
        if (!fit.fits) {
          fault(
            "text-fit",
            w.ev.ply,
            `${where}: its text does not fit its box even at ${fit.floor.toFixed(0)} px (it needs ${fit.needs.join("x")} px, the box has ${fit.has.join("x")}); shorten it`,
            w.start,
          );
          break;
        }
      }
      const mid = w.frames[Math.floor(w.frames.length / 2)];
      if (mid) {
        stills.push({
          ply: w.ev.ply,
          kind: "overlay",
          sound:
            w.ev.sound ??
            (w.ev.audio === "own" ? clipSoundName(w.ev.asset) : null),
          place: { where: place.where, scale: place.scale },
          file: timeline[mid.image].file,
          at: mid.at,
        });
      }
    }
    stills.sort((a, b) => a.at - b.at);
  };

  /** When the last move landed (land), for the capture picture's pounce. */
  /*
    No dot line crosses a wall that its frame shows (Nil, 2026-10-31, the
    revise of v-2026-10-31-9: "such editing blunders shouldn't reach me").
    Each line is read back from what the page draws: the part of it drawn
    so far, sampled along its points and turned into the grid's cells, and
    each step from cell to cell must be open on the frame's board
    (firstBlockedStep). onBoard cuts the walks, so a hit means the cut
    failed: it stops the render, once a line and ply.
  */
  const wallHits = new Set();
  const PATH_SAMPLES_A_CELL = 8;
  const drawnCells = (l) => {
    // The drawn part as the page draws it (walkDrawnPolyline): its i-th
    // segment lies on the walk's i-th step, sampled as that whole step is.
    const drawn = walkDrawnPolyline(l.points, l.drawn);
    const cells = [];
    const add = ({ x, y }) => {
      const cell = [
        Math.floor((y - GRID.y(0)) / GRID.pitchY),
        Math.floor((x - GRID.x(0)) / GRID.pitchX),
      ];
      const last = cells.at(-1);
      if (!last || last[0] !== cell[0] || last[1] !== cell[1]) {
        cells.push(cell);
      }
    };
    add(drawn[0]);
    for (let i = 0; i + 1 < drawn.length; i += 1) {
      const [a, b] = [drawn[i], drawn[i + 1]];
      const step = Math.hypot(
        l.points[i + 1].x - l.points[i].x,
        l.points[i + 1].y - l.points[i].y,
      );
      const n = Math.max(
        1,
        Math.ceil((step / GRID.pitchX) * PATH_SAMPLES_A_CELL),
      );
      for (let j = 1; j <= n; j += 1) {
        const u = j / n;
        add({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
      }
    }
    return cells;
  };
  const checkPathWalls = (state, meta) => {
    const lines = state.path?.lines ?? [];
    if (lines.length === 0) return;
    const index = boardIndexOf.get(state.board);
    if (index === undefined) {
      throw new Error(
        `a frame draws a walk on a board that is not a position (${state.board})`,
      );
    }
    const grid = gridShown(index, state.erase);
    const name = ([r, c]) => `${String.fromCharCode(97 + c)}${GRID.rows - r}`;
    lines.forEach((l, n) => {
      if (!(l.alpha > 0 && l.drawn > 0)) return;
      const cells = drawnCells(l);
      const k = firstBlockedStep(grid, cells);
      const key = `${meta.kind}|${meta.ply}|${n}`;
      if (k < 0 || wallHits.has(key)) return;
      wallHits.add(key);
      fault(
        "path-through-wall",
        meta.ply ?? null,
        `a walk drawn on ply ${meta.ply} (${meta.kind}, line ${n + 1}${l.alpha < 1 ? `, alpha ${l.alpha.toFixed(2)}` : ""}) crosses a wall the frame shows, from ${name(cells[k])} to ${name(cells[k + 1])}`,
      );
    });
  };
  let captureLandAt = null;
  const emit = async (state, seconds, meta = {}) => {
    checkPathWalls(state, meta);
    const overlaid = () => state.segment === "play" && liveOverlay() !== null;
    const pouncing = () =>
      !!state.capture &&
      captureLandAt !== null &&
      elapsed - captureLandAt < CAPTURE_POUNCE_SECONDS;
    // The evaluation strip moving to a move's value, frame by frame.
    const striping = () =>
      !!state.evalStrip && evalMoving(boardIndexOf.get(state.board));
    if (!overlaid() && !pouncing() && !striping()) {
      await shoot(state, seconds, meta);
      return;
    }
    const frames = Math.round(seconds * FPS);
    let used = 0;
    for (
      ;
      used < frames && (overlaid() || pouncing() || striping());
      used += 1
    ) {
      let s = state;
      let kind = meta.kind;
      if (striping()) {
        s = { ...s, evalStrip: evalStripAt(boardIndexOf.get(state.board)) };
      }
      if (pouncing()) {
        s = {
          ...s,
          capture: {
            ...s.capture,
            pounce: (elapsed - captureLandAt) / CAPTURE_POUNCE_SECONDS,
          },
        };
        if (kind === "move") kind = "capture";
      }
      const o = overlayFrame(s);
      if (o) {
        s = { ...s, overlay: o };
        // The ending's bar takes the caption's place: never two captions at
        // once (Nil, 2026-12-05, C92: "there are 2 top captions ... avoid
        // double captions in all instances").
        if (o.form === "bar") s = { ...s, caption: "" };
        // The resign card holds the race in view: the counters flash, the
        // winner's small walk against the loser's long one (C42).
        if (o.card === "resign-flag" && s.race) {
          s = { ...s, race: { ...s.race, flash: o.t % 1.1 } };
        }
        if (kind === "move" || kind === "initial") kind = "overlay";
      }
      await shoot(s, 1 / FPS, { ...meta, kind });
    }
    if (used < frames) {
      // The strip at rest now, not as it was when the state was made.
      const rest = state.evalStrip
        ? { ...state, evalStrip: evalStripAt(boardIndexOf.get(state.board)) }
        : state;
      await shoot(rest, (frames - used) / FPS, meta);
    }
  };

  /**
   * The capture picture of the last board (CAPTURE_PLACE), or null. Its two
   * pawns are CATCH's, as they stood before the last move: the one that waits
   * on the capture cell and the one that comes onto it. Each is cut from that
   * board, where it stands alone at full size, with its own cell's colour made
   * clear (stage.html __pawnSprite). The last board has no pawn on that cell
   * (TURN_LOOK).
   */
  const catchPictures = await (async () => {
    const L = LAST_BOARD;
    if (!wallz || !CAPTURE_PLACE) return null;
    const { s, catcher, caught, boxes } = CAPTURE_PLACE;
    const boardUrl = (i) =>
      `data:image/png;base64,${readFileSync(pageFrames[i]).toString("base64")}`;
    const colourAt = (url, x, y) =>
      stage.evaluate(
        ([u, b]) => window.__cellColour(u, b),
        [url, { x0: x - s / 2, y0: y - s / 2, x1: x + s / 2, y1: y + s / 2 }],
      );
    /*
      Each pawn of the picture, composed from the board's own art for its
      seat and type (seatPawnArt, as a reactor's prey), not cut from the
      board image: the cut took what the page drew round the pawn (Nil,
      2026-10-30, C21: "weird vertical edge" at v-2026-10-30-7's catch, the
      yellow glow on the wall just placed, and the cell's rank label). A
      capture made before the pawn art was kept falls back to the cut.
    */
    let artPage = null;
    const sprite = async (p, name, face) => {
      const file = `capture-${name}${face ? `-${face}` : ""}.png`;
      const found = seatPawnArt(p.player, p.type);
      if (found.length === 1) {
        artPage ??= await newComposePage(browser, portraitPageOptions);
        const path = join(WORK, file);
        await composePawn(
          artPage,
          found[0].src,
          path,
          faceDrawing(found[0], face),
        );
        // As a data: URL: a file: one taints the stage's canvas.
        const data = `data:image/png;base64,${readFileSync(path).toString("base64")}`;
        return {
          src: fileUrl(path),
          art: await stage.evaluate((u) => window.__artBox(u), data),
        };
      }
      // Which path made the picture, for the vet (review 102 N1).
      log(
        `capture picture: ${file} cut from the board, ${
          !pawnArt
            ? "this capture has no pawn art"
            : `${found.length} pawn arts for ${SEAT_COLORS(replay)[p.player]} ${p.type}, not one`
        }`,
      );
      const url = boardUrl(L - 1);
      const { png, art } = await stage.evaluate(
        ([u, b, key]) => window.__pawnSprite(u, b, key),
        [
          url,
          {
            x0: p.x - p.w / 2,
            y0: p.y - p.h / 2,
            x1: p.x + p.w / 2,
            y1: p.y + p.h / 2,
          },
          await colourAt(url, p.x, p.y),
        ],
      );
      const path = join(WORK, file);
      writeFileSync(path, Buffer.from(png.split(",")[1], "base64"));
      return { src: fileUrl(path), art };
    };
    // Where each pawn's art is drawn (its box less the picture's clear
    // margin): what an overlay avoids (pawnBoxes).
    const artIn = (b, a) => ({
      x0: b.x + a.x0 * b.w,
      y0: b.y + a.y0 * b.h,
      x1: b.x + a.x1 * b.w,
      y1: b.y + a.y1 * b.h,
    });
    // A face changes when the piece lands, never as it glides (Wall Game
    // Director, 2026-12-29).
    const pictureOn = async (i) => {
      const mouse = await sprite(caught, "mouse", faceOf(caught, i));
      const cat = await sprite(catcher, "cat", faceOf(catcher, i));
      return {
        ...boxes,
        mouseSrc: mouse.src,
        catSrc: cat.src,
        mouseArt: artIn(boxes.mouse, mouse.art),
        catArt: artIn(boxes.cat, cat.art),
      };
    };
    const landed = await pictureOn(L);
    const gliding = await pictureOn(L - 1);
    await artPage?.close();
    return { landed, gliding };
  })();
  const capturePicture = catchPictures?.landed ?? null;

  /**
   * The position (board index) whose numbers wait for its `race` flash
   * (timeline-frames.mjs raceWaitsForFlash), and the caption with them, as
   * in an explain; null when none waits.
   */
  let racePending = null;
  /** Whether the race flash that plays now brings the numbers that waited. */
  let raceTicksInFlash = false;
  /**
   * The race counter at a position (board index), or null when the video
   * shows none: red on the left, blue on the right, each with its steps,
   * and which number changed with the move that led here. `t` is the
   * seconds since that move landed; the counter is settled from
   * RACE_TICK_SECONDS on. While `racePending` is the position, the counter
   * still shows the one before it, settled.
   */
  const raceHud = (boardIndex, t = RACE_TICK_SECONDS) => {
    if (!wallz || !RACE_DISTANCES) return null;
    if (boardIndex === racePending) return raceHud(boardIndex - 1);
    const now = RACE_DISTANCES[boardIndex];
    const before = RACE_DISTANCES[boardIndex - 1] ?? now;
    const seat = (id) => ({
      // "BOT" and "BRO"; two humans, or two bots, that no list calls bro
      // have their colour ("Red Bot" is too long here).
      word: dailyName(id).split(" ")[0].toUpperCase(),
      hex: side(id).hex,
      n: now[id],
      changed: now[id] !== before[id],
    });
    return { a: seat(redSeat), b: seat(blueSeat), t };
  };
  /**
   * A frame's walks on board `boardIndex`, as every state carries them: the
   * lines cut where this board's walls stop them (onBoard), the pawns as
   * the page drew them, and what the page paints (walkPaint).
   */
  const pathOnBoard = (path, boardIndex, erase) => {
    const onThisBoard = {
      ...path,
      lines: path.lines.map((l) => onBoard(l, gridShown(boardIndex, erase))),
      pawns: (pawnSpots.get(boardIndex) ?? []).map(({ x, y, w, h }) => ({
        x,
        y,
        w,
        h,
      })),
      walls: wallBoxes(boardIndex),
    };
    return { ...onThisBoard, ...walkPaint(onThisBoard) };
  };
  /** The catch, or the cell a game ended on, as boxes on the board image. */
  const endBoxes = (endAt) => [
    {
      x0: endAt.x - GRID.pitchX / 2,
      y0: endAt.y - GRID.pitchY / 2,
      x1: endAt.x + GRID.pitchX / 2,
      y1: endAt.y + GRID.pitchY / 2,
    },
    ...(capturePicture ? [capturePicture.mouseArt, capturePicture.catArt] : []),
  ];
  const unionOf = (boxes) => ({
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  });
  /**
   * What a replay ending of ply `plyIndex` places over the board as its
   * camera leaves it: the point it pushes in on (`origin`), the side of its
   * badge, and its word (stamp-spot.mjs finishSpot), or null for a game that
   * ends with none. The badge keeps left, and goes right only where it hides
   * less of the catch and the last move's arrows there. The word keeps off
   * the catch, the badge and the credit, and off the arrows and the other
   * pawns where it can.
   */
  const replayLook = async (plyIndex, endAt) => {
    const ends = endBoxes(endAt);
    const origin = replayOrigin(endAt, unionOf(ends));
    const zoom = replayCamera(REPLAY_PUSH.seconds, origin);
    const shown = (boxes) => boxes.flatMap((b) => boxOnScreen(b, zoom) ?? []);
    // An arrow's head and shaft stay this near its line, in cells.
    const [rx, ry] = [0.4 * GRID.pitchX, 0.4 * GRID.pitchY];
    const arrows = (TURN_STEPS[plyIndex] ?? []).map(({ points }) => ({
      x0: Math.min(...points.map((p) => p.x)) - rx,
      y0: Math.min(...points.map((p) => p.y)) - ry,
      x1: Math.max(...points.map((p) => p.x)) + rx,
      y1: Math.max(...points.map((p) => p.y)) + ry,
    }));
    const { badge: left, credit } = await stage.evaluate(() =>
      window.__replayBoxes(),
    );
    const right = { ...left, x0: 1 - left.x1, x1: 1 - left.x0 };
    const hides = (box) =>
      shown([...ends, ...arrows]).reduce(
        (sum, b) =>
          sum +
          Math.max(0, Math.min(box.x1, b.x1) - Math.max(box.x0, b.x0)) *
            Math.max(0, Math.min(box.y1, b.y1) - Math.max(box.y0, b.y0)),
        0,
      );
    const badge = hides(right) < hides(left) - 1e-6 ? "right" : "left";
    if (!FINISH_WORD) return { origin, badge, stampSpot: null };
    const word = await stage.evaluate((w) => window.__stampBox(w), FINISH_WORD);
    const pawns = (pawnSpots.get(plyIndex + 1) ?? []).map((p) => ({
      x0: p.x - p.w / 2,
      y0: p.y - p.h / 2,
      x1: p.x + p.w / 2,
      y1: p.y + p.h / 2,
    }));
    const fit = Math.min(1, STAMP_MAX_WIDTH / word.w);
    const spot = finishSpot({
      size: { w: word.w * fit, h: word.h * fit },
      pad: GRID.pad,
      keep: [
        ...shown(ends),
        badge === "right" ? right : left,
        ...(credit ? [credit] : []),
      ],
      avoid: shown([...arrows, ...pawns]),
      punchFrom,
    });
    if (spot.covered > 1e-6) {
      fault(
        "stamp-covers",
        plyIndex,
        `the ending's word "${FINISH_WORD}" has no free place: at its smallest size it still covers ${(spot.covered / (GRID.pitchX * GRID.pitchY)).toFixed(2)} cells of the catch, the badge or the credit; use ending "gg"`,
      );
    }
    log(
      `ending word ${FINISH_WORD}: at ${spot.at.x.toFixed(2)}, ${spot.at.y.toFixed(2)}, ${Math.round(spot.fit * 100)}% of its size, slam from ${spot.pop.toFixed(2)}x; badge ${badge}`,
    );
    return { origin, badge, stampSpot: { ...spot, fit: spot.fit * fit } };
  };
  /**
   * The playing state of a position: the board, the caption, the race
   * counter and the goal line. Effects add to it through `extra`.
   */
  const playState = (boardIndex, extra = {}) => ({
    segment: "play",
    look: style.look,
    evalStrip: evalStripAt(boardIndex),
    caption: wallz
      ? captionAt(boardIndex === racePending ? boardIndex - 1 : boardIndex)
      : "",
    board: fileUrl(boardFrames[boardIndex]),
    top: filmedSide(seats.top),
    bottom: filmedSide(seats.bottom),
    race: raceHud(boardIndex),
    goal: wallz && goalOn ? GOAL_LINE : null,
    fastForward: fastForwardAt(boardIndex),
    /*
      Settled; emit plays its pounce frame by frame. It stays under every
      ending (Wall Game Director, 2026-10-29: without it the catch shrank
      back to two small icons under a gg or ko, and 2026-12-26 under a
      replay, which ends on it); a
      ko throws the caught pawn off, so only the catcher stays.
      Keep it (Nil, 2026-12-07, C96: the cat and mouse do not get small;
      capture-look.mjs).
    */
    capture:
      capturePicture && boardIndex === LAST_BOARD
        ? {
            ...capturePicture,
            pounce: 1,
            ...(extra.ending?.kind === "ko" && { mouseSrc: null }),
          }
        : null,
    ...extra,
    // A walk's number keeps off the pawns this board shows (stage.html
    // path; render vet, 2026-10-30: since walks go around the other pawns,
    // the "6" of v-2026-10-28-3's opening walks sat on a cat and a mouse).
    /*
      Each line is drawn on this board, so it is cut where this board's
      walls stop it (onBoard): an explain's ghost, the walk before the
      move, stays on after the move put its walls down (Wall Game
      Director, 2026-10-31: -8's ghost ran through >b5).
    */
    ...(extra.path && {
      path: pathOnBoard(extra.path, boardIndex, extra.erase),
    }),
  });

  /** The site's own click for a turn: one sound per turn, wall wins. */
  const moveClick = (
    plyIndex,
    hasWall = wallsOf(plyIndex).length > 0,
    variant = plyIndex,
  ) => {
    const take = MOVE_CLICK_VARIANTS[variant % MOVE_CLICK_VARIANTS.length];
    return {
      name: hasWall ? "wall" : "pawn",
      file: join(AUDIO_DIR, hasWall ? "wall.wav" : "pawn.wav"),
      rate: take.rate,
      // The site's own balance - a wall is quieter than a pawn there - times
      // one gain, so raising the moves does not flatten that relationship.
      gain:
        (hasWall ? SITE_VOLUMES.wall : SITE_VOLUMES.pawn) *
        MOVE_GAIN *
        take.gain *
        (fastRangeOf(plyIndex) ? FAST_FORWARD_CLICK_STEP : 1),
    };
  };
  /**
   * The ticks of a walk that starts to draw at `from`: one a step, as the
   * walk reaches it, so the steps can be counted by ear. The site's pawn
   * click, pitched up (TICK_RATE): short and dry, never a ding
   * (Wall Game Director, 2026-10-29: Nil disliked the three dings).
   * `fromStart`: one more tick as the walk starts, on the hunter's cell. An
   * explain draws on a still board after a mark, and its first step comes
   * a step's time later: without it, that was 1.6 s of silence on
   * VX-IPenv ply 11 (Wall Game Director and Wall Game PM, 2026-10-29).
   */
  const cueWalkTicks = (
    points,
    from,
    { fromStart = false, draw = walkDrawSeconds(points) } = {},
  ) => {
    const steps = points.length - 1;
    for (let k = fromStart ? 0 : 1; k <= steps; k += 1) {
      cue(
        {
          name: "tick",
          file: join(AUDIO_DIR, "pawn.wav"),
          rate: TICK_RATE,
          gain: SITE_VOLUMES.pawn * MOVE_GAIN,
        },
        "tick",
        // A catch leaves its hunter a walk of no steps.
        { at: from + (k / Math.max(steps, 1)) * draw },
      );
    }
  };
  /**
   * A picture that opened on a threat's move is about that danger, so it
   * ends before the save lands (SCRIPT.md); its fade may run into it (board
   * task b380724b).
   */
  const dangerOverSave = (plyIndex) => {
    const live = liveOverlay();
    if (!live || live.end === null || live.ev.seconds === null) return;
    if (live.ev.ply !== plyIndex - 1 || !savesAt(REPLAYED, plyIndex)) return;
    const over = live.end - TEXT_TIMING.overlayFade - elapsed;
    if (over < 0.5 / FPS) return;
    // Down to 0.05 s, the slack for a value that is one already.
    const most = Math.floor((live.ev.seconds - over) * 20 + 1e-6) / 20;
    fault(
      "danger-over-save",
      live.ev.ply,
      `the ${live.ev.asset} overlay is still up for ${over.toFixed(2)} s after the save on ply ${plyIndex} lands: a danger reaction ends before the save, so ${most < EDL_LIMITS.overlaySeconds[0] ? "slow the move or drop the picture" : `give it ${most.toFixed(2)} s at most`}`,
      elapsed,
    );
  };
  /** The move of `plyIndex` lands on the next frame: its click and its time. */
  const land = (plyIndex) => {
    dangerOverSave(plyIndex);
    cue(moveClick(plyIndex), "move");
    landCues.set(plyIndex, cues[cues.length - 1]);
    moveTimes.push({ ply: plyIndex, at: elapsed });
    if (plyIndex === LAST_BOARD - 1) captureLandAt = elapsed;
  };

  /*
    The cold open (edl.mjs coldOpenPly, audit item 2): the video starts on
    the key position, caption up, that ply's walls glowing and the camera
    pushing in on them, with that move's own click; then it cuts to the VS
    overlay and the game. No overlay on these frames: they come before it.
  */
  const coldPly = wallz && PLAYS_OPENING ? EDL.coldOpenPly : null;
  if (coldPly !== null) {
    const terms = String(history[coldPly].notation ?? "")
      .split(".")
      .filter(Boolean);
    const walls = terms.filter((t) => t.startsWith(">") || t.startsWith("^"));
    const at = cellOfPly(coldPly);
    const z = frameZoom(
      walls.length > 0 ? walls : at ? [termOfCell(at)] : ["a1"],
      COLD_OPEN_SCALE,
      {
        boards: [coldPly + 1],
        label: `cold open on ply ${coldPly}`,
        report: (kind, m) => fault(kind, coldPly, m),
      },
    );
    cue(moveClick(coldPly), "cold-open");
    const coldLit = litWalls(walls, coldPly + 1);
    const frames = Math.round(COLD_OPEN_SECONDS * FPS);
    for (let i = 0; i < frames; i += 1) {
      const t = i / FPS;
      const push = easeInOut(t / COLD_OPEN_SECONDS);
      await shoot(
        playState(coldPly + 1, {
          zoom: { ...z, scale: 1 + (z.scale - 1) * push },
          ...(walls.length > 0 && {
            trap: { t, ...coldLit, lit: true },
          }),
        }),
        1 / FPS,
        { kind: "cold-open", ply: coldPly },
      );
    }
    log(`cold open: ply ${coldPly}, ${COLD_OPEN_SECONDS}s`);
  }

  goalOn = wallz && PLAYS_OPENING;
  /**
   * The second the VS sound plays: as the opening's first name shows
   * (Nil, 2026-11-05, C56), or at the opening's start with no names.
   */
  let vsHitAt = null;

  // --- the VS screen, animated
  if (style.vsSeconds > 0 && PLAYS_OPENING) {
    const vsFrames = Math.round(style.vsSeconds * FPS);
    // The VS stamp, aligned so its impact meets the visual punch.
    const vsSound = sounds[style.vsSound];
    if (existsSync(vsSound.file)) {
      const lead = vsSound.hitOffsetSeconds?.() ?? 0;
      const startAt = style.vsSeconds * vsPunchFraction - lead;
      if (startAt < 0) {
        log(
          `WARNING: the VS segment is too short for a ${lead}s lead-in; the impact will be clipped.`,
        );
      }
      cue(vsSound, "vs", { at: Math.max(0, startAt) });
    } else {
      log(
        `VS sound missing at ${vsSound.file}; falling back to the site's start sound`,
      );
      cue(
        {
          name: "game_start",
          file: join(AUDIO_DIR, "game_start.mp3"),
          gain: SITE_VOLUMES.gameStart,
        },
        "vs",
      );
    }
    for (let i = 0; i < vsFrames; i += 1) {
      await emit(
        {
          segment: "vs",
          look: style.look,
          t: i / (vsFrames - 1),
          a: filmedSide(seats.top),
          b: filmedSide(seats.bottom),
        },
        1 / FPS,
        { kind: "vs-transition" },
      );
    }
    log("vs screen rendered");
  }
  // A cold open is the hook, so the music is already under it.
  const musicStart = coldPly !== null ? 0 : elapsed;

  // --- the moves
  await stage.evaluate((state) => window.__stage(state), playState(START_PLY));
  const boardRectNow = () =>
    stage.evaluate(() => {
      const rect = document.getElementById("boardCam").getBoundingClientRect();
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    });
  const encodedBoardRect = await boardRectNow();

  /**
   * The boxes a viewer must see, measured at rest (stage.html
   * __layoutBoxes), for the RESULT line and crew.mjs check. The renderer
   * holds them to their areas itself too (edl.mjs areaOf): a layout that
   * breaks one stops here,
   * before any frame is spent.
   */
  const layoutBoxes = wallz
    ? await stage.evaluate((a) => window.__layoutBoxes(a), {
        captions: CAPTIONS,
        race: Boolean(RACE_DISTANCES),
        goal: Boolean(GOAL_LINE),
        credit: Boolean(CREDIT),
        strip: Boolean(strip),
      })
    : null;
  /**
   * The apps' buttons (edl.mjs BUTTONS_ZONE) on the board at rest, 0..1:
   * the edge-to-edge board reaches under them (C58); no overlay with words
   * and no opening name goes there.
   */
  const buttonsOnBoard = layoutBoxes?.board
    ? {
        x0: (BUTTONS_ZONE.x - layoutBoxes.board.x) / layoutBoxes.board.w,
        y0: (BUTTONS_ZONE.y - layoutBoxes.board.y) / layoutBoxes.board.h,
        x1:
          (BUTTONS_ZONE.x + BUTTONS_ZONE.w - layoutBoxes.board.x) /
          layoutBoxes.board.w,
        y1:
          (BUTTONS_ZONE.y + BUTTONS_ZONE.h - layoutBoxes.board.y) /
          layoutBoxes.board.h,
      }
    : null;
  /*
    The board's cells in the video's frame, at rest with no zoom, in
    board-grid.mjs boardGrid's own shape ({clip, first, last, cols, rows},
    css px of the frame): boardGrid(layout.grid) maps a cell to the frame,
    so the daily app can crop around a cell (Video Editor (daily app),
    2026-10-29). A zoom moves the board: then it does not hold.
  */
  const layoutGrid = wallz
    ? await stage.evaluate(
        ({ c, first, last, cols, rows }) => {
          const w = document
            .getElementById("boardWrap")
            .getBoundingClientRect();
          const box = { x: w.x, y: w.y, width: w.width, height: w.height };
          const inFrame = (r) => ({
            x: box.x + ((r.x - c.x) / c.width) * box.width,
            y: box.y + ((r.y - c.y) / c.height) * box.height,
            width: (r.width / c.width) * box.width,
            height: (r.height / c.height) * box.height,
          });
          return {
            clip: box,
            first: inFrame(first),
            last: inFrame(last),
            cols,
            rows,
          };
        },
        {
          c: clip,
          first: cellRects.first,
          last: cellRects.last,
          cols: GRID.cols,
          rows: GRID.rows,
        },
      )
    : null;
  for (const [name, b] of Object.entries(layoutBoxes ?? {})) {
    const area = areaOf(name);
    if (
      b.x < area.x ||
      b.y < area.y ||
      b.x + b.w > area.x + area.w ||
      b.y + b.h > area.y + area.h
    ) {
      throw new Error(
        `the ${name} box ${JSON.stringify(b)} is outside its area ${JSON.stringify(area)}`,
      );
    }
    if (underButtons(name, b)) {
      throw new Error(
        `the ${name} box ${JSON.stringify(b)} is under the apps' buttons ${JSON.stringify(BUTTONS_ZONE)}`,
      );
    }
  }
  if (GOAL_LINE) {
    const fit = await stage.evaluate(() => window.__goalFit());
    if (!fit.fits) {
      fault(
        "text-fit",
        null,
        `the goal line does not fit one line at its smallest size: ${GOAL_LINE}`,
      );
    }
    log(`goal line: "${GOAL_LINE}", ${fit.size}px`);
  }
  if (strip) {
    const fit = await stage.evaluate(() => window.__stripFit());
    if (!fit.fits) {
      fault(
        "text-fit",
        null,
        `the call to action does not fit STRIP_AREA on one line at its smallest size: ${[EDL?.cta ?? DEFAULT_CTA, ...(PUZZLE ? [PUZZLE.cta] : [])].join(" / ")}`,
      );
    }
    log(
      `strip: ${EDL?.cta ?? DEFAULT_CTA}, ${fit.size}px, box ${JSON.stringify(layoutBoxes.strip)}`,
    );
  }

  /**
   * Each caption beat's measured line count and text width (stage.html
   * __captionText), for the RESULT line, keyed like its box: the daily
   * check fails a beat that wraps. Measured at rest, like the boxes, in the
   * same CSS px: not in the frame loop, where a shake or zoom scales them.
   */
  const captionText = wallz
    ? await stage
        .evaluate((c) => window.__captionText(c), CAPTIONS)
        .then((beats) => ({
          ...(CAPTIONS[0] && { caption: beats[0] }),
          ...(CAPTIONS[1] && { payoff: beats[1] }),
          ...(CAPTIONS[2] && { payoff2: beats[2] }),
        }))
    : null;

  /**
   * The puzzle's question on the board (stage.html paintAsk, __askFit):
   * one line, no wider than 90% of the board. At the board's edge it is
   * ASK_SMALL (stage.html) of the caption's size; a question too long for that
   * shrinks under it, so the render stops here, before any frame (VR1,
   * review 198). It settles on the edge askEdge picks.
   */
  let puzzleAskEdge = "top";
  if (wallz && PUZZLE) {
    const askFit = await stage.evaluate((a) => window.__askFit(a), PUZZLE.ask);
    log(
      `puzzle question: "${PUZZLE.text}" ${askFit.small.toFixed(1)} px at the board's edge (${askFit.planned.toFixed(1)} px planned)`,
    );
    if (!askFit.fits) {
      fault(
        "text-fit",
        null,
        `the puzzle's question "${PUZZLE.text}" is ${askFit.small.toFixed(1)} px at the board's edge, under its ${askFit.planned.toFixed(1)} px: it is wider than 90% of the board`,
      );
    }
    const settled = askEdge({
      size: askFit.box,
      walls: wallBoxes(PUZZLE.board),
      blocked: PUZZLE_ASK_BLOCKED,
    });
    if (settled) {
      puzzleAskEdge = settled.edge;
      if (settled.crossed.length > 0) {
        fault(
          "puzzle-ask-wall",
          PUZZLE.ply,
          `the puzzle's question crosses ${settled.crossed.map((w) => w.what).join(", ")} at the board's ${settled.edge} edge: the other edge has ${PUZZLE_ASK_BLOCKED[settled.edge === "top" ? "bottom" : "top"] ? "a pawn" : "no fewer walls"}`,
        );
      }
    }
  }

  /**
   * The credit as the stage fitted it (stage.html __creditText): one line
   * per track and no more, inside its width in the GG card or the board's
   * corner, or the render stops here, before any frame.
   */
  const creditText =
    wallz && CREDIT_LINES
      ? await stage.evaluate(() => window.__creditText())
      : null;
  if (creditText && creditText.lines !== CREDIT_LINES.length) {
    fault(
      "text-fit",
      null,
      `the credit takes ${creditText.lines} lines at its smallest size, not ${CREDIT_LINES.length}: ${CREDIT}`,
    );
  } else if (creditText && !creditText.fits) {
    fault(
      "text-fit",
      null,
      `the credit does not fit its width in its corner: ${CREDIT}`,
    );
  }
  /** The credit over the ending, `t` seconds after the ending began. */
  const creditAt = (t) =>
    creditText ? { a: Math.min(1, t / CREDIT_FADE_SECONDS) } : undefined;

  /**
   * Where each stamp and trap word lands (stampSpot) and how much it shrinks
   * to fit (STAMP_MAX_WIDTH), keyed by its event.
   */
  const stampSpots = new Map();
  /**
   * What the lint says of a stamp or trap word when it plays: `covers`, it
   * covers some of its move (stamp-covers warns), and `flat`, something at
   * its edge leaves it almost no slam (stamp-flat, a note); each a message
   * or null. The kinds stay literal in fault() calls, where the LINT_KINDS
   * test reads them.
   */
  const stampLints = new Map();
  /** How big a stamp starts its slam (stage.html punch at its start). */
  const punchFrom = await stage.evaluate(() => window.__PUNCH_FROM);
  /**
   * The colour of each scared or laughing mouse's cell with no pawn, read
   * from the board it shows (stage.html __cellColour), for the window its
   * crop moves in.
   */
  const cellColours = new Map();
  /**
   * Each knock's cat and the way it taps (edl.mjs `knock`): the hunter
   * beside the knock's wall whose target is the cell across it, on the
   * board after the move, and the direction from it to its target. A knock
   * with no such cat stops the render (knock-standoff) and is left out.
   * @type {Map<object, { cat: string, dir: { x: number, y: number } }>}
   */
  const KNOCKS = new Map();
  for (const ev of EVENTS.filter((e) => e.kind === "knock")) {
    const board = ev.ply + 1;
    const m = ev.wall.match(/^([>^])([a-z])(\d+)$/);
    const col = m[2].charCodeAt(0) - "a".charCodeAt(0);
    const row = Number(m[3]);
    const here = `${m[2]}${row}`;
    const across =
      m[1] === "^"
        ? `${m[2]}${row + 1}`
        : `${String.fromCharCode("a".charCodeAt(0) + col + 1)}${row}`;
    const track = REPLAYED.tracks.find(
      (t) =>
        (t.hunterCells[board] === here && t.targetCells[board] === across) ||
        (t.hunterCells[board] === across && t.targetCells[board] === here),
    );
    if (!track) {
      fault(
        "knock-standoff",
        ev.ply,
        `the knock on ply ${ev.ply} names ${ev.wall}, between ${here} and ${across}, and after the move no hunter stands on one with its target on the other (${REPLAYED.tracks.map((t) => `${seatColors?.[t.hunter.player] ?? `player ${t.hunter.player}`} ${t.hunter.type} ${t.hunterCells[board]}, its target ${t.targetCells[board]}`).join("; ")})`,
        0,
      );
      continue;
    }
    const cat = track.hunterCells[board];
    const from = cellAtTerm(cat);
    const to = cellAtTerm(track.targetCells[board]);
    KNOCKS.set(ev, {
      cat,
      dir: { x: Math.sign(to.x - from.x), y: Math.sign(to.y - from.y) },
    });
  }
  for (const ev of EVENTS) {
    const term =
      ev.kind === "scared" || ev.kind === "laugh"
        ? ev.cell
        : ev.kind === "knock"
          ? KNOCKS.get(ev)?.cat
          : undefined;
    if (term === undefined) continue;
    const at = cellAtTerm(term);
    cellColours.set(
      ev,
      await stage.evaluate(
        ([url, box]) => window.__cellColour(url, box),
        [
          `data:image/png;base64,${readFileSync(pageFrames[ev.ply + 1]).toString("base64")}`,
          {
            x0: at.x - GRID.cellX / 2,
            y0: at.y - GRID.cellX / 2,
            x1: at.x + GRID.cellX / 2,
            y1: at.y + GRID.cellX / 2,
          },
        ],
      ),
    );
    log(`${ev.kind} on ${term}, ply ${ev.ply}: cell ${cellColours.get(ev)}`);
  }
  /** The beats with a mark beside a cell's pawn, and how long each plays. */
  const MARK_SECONDS = {
    ...FX_SECONDS,
    scared: SCARED_SECONDS,
    laugh: LAUGH_SECONDS,
  };
  /**
   * What a beat moves when an arrow ends or passes under its pawn: the pawn
   * alone, over the board without it. {} elsewhere: the whole cell moves.
   */
  const shakenPawn = (ev, term) => {
    const pictures = TURN_BOARDS?.loose.get(ev)?.get(term);
    return pictures
      ? { board: fileUrl(pictures.pawn), behind: fileUrl(pictures.behind) }
      : {};
  };
  /**
   * What the stage paints for a mark beside a cell's pawn on board `ply`,
   * its time left out: a scared or laughing mouse's beat (paintBeat) or a
   * react, blunder or brilliant mark (paintCellFx), on `side`. One builder
   * for both the frames and the measure, so the measure is what plays.
   */
  const markState = (ev, ply, side) => {
    const at = cellAtTerm(ev.cell);
    const size = GRID.pitchX;
    return ev.kind === "scared" || ev.kind === "laugh"
      ? {
          beat: {
            kind: ev.kind,
            // A mouse that laughs is not scared while it does.
            board: fileUrl(
              (ev.kind === "laugh" && TURN_BOARDS?.calm[ply]) ||
                boardFrames[ply],
            ),
            cell: at,
            size,
            cellSize: GRID.cellX,
            ...shakenPawn(ev, ev.cell),
            under: cellColours.get(ev),
            side,
          },
        }
      : {
          cellFx: {
            kind: ev.kind,
            cell: at,
            size,
            side,
            emoji: ev.kind === "react" ? REACTIONS[ev.emoji] : undefined,
          },
        };
  };
  /**
   * The side of each mark beside a cell's pawn (MARK_SECONDS): one where
   * the mark, measured on the stage on every frame it plays (__beatBox,
   * __cellFxBox), covers no wall of its board, when there is one (Wall
   * Game Director, 2026-10-29: the eyes on VX ply 8 covered half of a cage
   * wall's end for 1.2 s); else bubbleSide's, and the lint warns
   * (fxCovers, as the event plays). A side where the mark hides another
   * pawn comes last, and the render stops if every side does (fxHides).
   */
  const fxSides = new Map();
  const fxCovers = new Map();
  const fxHides = new Map();
  /** The marks cut by the board's edge on every side they can take. */
  const fxCuts = new Map();
  for (const ev of EVENTS) {
    if (!(ev.kind in MARK_SECONDS)) continue;
    const board = ev.ply + 1;
    const at = cellAtTerm(ev.cell);
    const walls = wallBoxes(board);
    // The other pawns, as the page drew them: not the mark's own.
    const pawns = (pawnSpots.get(board) ?? [])
      .filter(
        (p) =>
          Math.hypot((p.x - at.x) / GRID.pitchX, (p.y - at.y) / GRID.pitchY) >
          0.3,
      )
      .map((p) => ({
        x0: p.x - p.w / 2,
        y0: p.y - p.h / 2,
        x1: p.x + p.w / 2,
        y1: p.y + p.h / 2,
        what: `pawn on ${cellUnder(p.x, p.y)}`,
      }));
    const hides = new Map();
    const covers = new Map();
    const cuts = new Set();
    const ts = Array.from(
      { length: Math.round(MARK_SECONDS[ev.kind] * FPS) },
      (_, i) => i / FPS,
    );
    for (const side of Object.keys(BUBBLE_SIDES)) {
      const box = await stage.evaluate(
        ([m, t]) =>
          m.beat
            ? window.__beatBox(m.beat, t)
            : window.__cellFxBox(m.cellFx, t),
        [markState(ev, board, side), ts],
      );
      const hit = walls.find((k) => depthInto(box, k) > TOUCH_CELLS);
      if (hit) covers.set(side, hit.what);
      const under = pawns.find((k) => depthInto(box, k) > TOUCH_CELLS);
      if (under) hides.set(side, under.what);
      if (cutByEdge(box)) cuts.add(side);
    }
    const side = bubbleSide(
      board,
      at,
      new Set(covers.keys()),
      new Set(hides.keys()),
      cuts,
    );
    if (cuts.has(side)) {
      fxCuts.set(
        ev,
        `the ${ev.kind} mark on ${ev.cell} runs off the board's edge: the side it takes (${side}) is cut by the board's edge`,
      );
    }
    fxSides.set(ev, side);
    if (hides.has(side)) {
      fxHides.set(
        ev,
        `the ${ev.kind} mark on ${ev.cell} hides the ${hides.get(side)}: every side it can take hides a pawn; move the mark to another ply`,
      );
    }
    if (covers.has(side)) {
      fxCovers.set(
        ev,
        `the ${ev.kind} mark on ${ev.cell} covers the ${covers.get(side)}: every side it can take ${hides.size > 0 ? "hides a pawn or " : ""}covers a wall`,
      );
    }
    log(
      `${ev.kind} on ${ev.cell}, ply ${ev.ply}: ${side}${hides.size > 0 ? ` (hides a pawn: ${[...hides].map(([k, w]) => `${k} ${w}`).join(", ")})` : ""}${covers.size > 0 ? ` (covers a wall: ${[...covers].map(([k, w]) => `${k} ${w}`).join(", ")})` : ""}`,
    );
  }
  /*
    The resign card's flags (Nil, 2026-11-01, ask 3d2f28e7: "what if we
    make both pawns weave the resign flag?"; Wall Game Director: a small
    white flag beside each pawn of the side that resigned, no pointer).
    Each takes a side of its pawn as a mark does (bubbleSide), measured on
    the stage over the card's time (__resignFlagBox): it hides no other
    pawn and not the flag before it, or the render stops, and it covers no
    wall when a side can, or the lint warns. The card's words keep off
    both (placeOverlays, `flags`).
  */
  const RESIGN_FLAGS = new Map();
  for (const ev of EVENTS) {
    if (ev.kind !== "overlay" || OVERLAYS[ev.asset].card !== "resign-flag") {
      continue;
    }
    if (!outcome?.winnerId) continue;
    const board = ev.ply + 1;
    const loser = outcome.winnerId === 1 ? 2 : 1;
    const walls = wallBoxes(board);
    const ts = Array.from(
      { length: Math.round(OVERLAYS[ev.asset].seconds * FPS) },
      (_, i) => i / FPS,
    );
    const flags = [];
    const boxes = [];
    const hidden = [];
    const covered = [];
    for (const piece of ["cat", "mouse", "elephant", "dog"]) {
      const cell = pawnCell(REPLAYED.states[board].pawns, loser, piece);
      if (!cell) continue;
      const at = cellAt(cell);
      const term = termOfCell(cell);
      const keepOff = [
        ...(pawnSpots.get(board) ?? [])
          .filter(
            (p) =>
              Math.hypot(
                (p.x - at.x) / GRID.pitchX,
                (p.y - at.y) / GRID.pitchY,
              ) > 0.3,
          )
          .map((p) => ({
            x0: p.x - p.w / 2,
            y0: p.y - p.h / 2,
            x1: p.x + p.w / 2,
            y1: p.y + p.h / 2,
            what: `pawn on ${cellUnder(p.x, p.y)}`,
          })),
        ...boxes,
      ];
      const hides = new Map();
      const covers = new Map();
      const measured = new Map();
      for (const side of Object.keys(BUBBLE_SIDES)) {
        const box = await stage.evaluate(
          ([f, t]) => window.__resignFlagBox(f, t),
          [{ size: GRID.pitchX, alpha: 1, flags: [{ cell: at, side }] }, ts],
        );
        measured.set(side, box);
        const hit = walls.find((k) => depthInto(box, k) > TOUCH_CELLS);
        if (hit) covers.set(side, hit.what);
        const under = keepOff.find((k) => depthInto(box, k) > TOUCH_CELLS);
        if (under) hides.set(side, under.what);
      }
      const side = bubbleSide(
        board,
        at,
        new Set(covers.keys()),
        new Set(hides.keys()),
      );
      const box = measured.get(side);
      flags.push({ cell: at, side });
      boxes.push({
        x0: box.x,
        y0: box.y,
        x1: box.x + box.w,
        y1: box.y + box.h,
        what: `the flag of the ${piece} on ${term}`,
      });
      if (hides.has(side)) {
        hidden.push(
          `the resign flag of the ${piece} on ${term} hides the ${hides.get(side)}: every side it can take does`,
        );
      }
      if (covers.has(side)) {
        covered.push(
          `the resign flag of the ${piece} on ${term} covers the ${covers.get(side)}: every side it can take ${hides.size > 0 ? "hides something or " : ""}covers a wall`,
        );
      }
      log(`resign flag of the ${piece} on ${term}: ${side}`);
    }
    RESIGN_FLAGS.set(ev, { size: GRID.pitchX, flags, boxes });
    if (hidden.length > 0) fxHides.set(ev, hidden.join("; "));
    if (covered.length > 0) fxCovers.set(ev, covered.join("; "));
  }
  if (wallz) {
    for (const ev of EVENTS) {
      if (ev.kind !== "stamp" && ev.kind !== "trap") continue;
      const measured = await stage.evaluate(
        (t) => window.__stampBox(t),
        ev.text,
      );
      const fit = Math.min(1, STAMP_MAX_WIDTH / measured.w);
      const spotOn = (ply, shrink) =>
        placeStamp(
          ply + 1,
          ply,
          { w: measured.w * fit * shrink, h: measured.h * fit * shrink },
          ev.kind === "trap" ? ev.walls : [],
          punchFrom,
        );
      /*
        A word with little room to slam shrinks, by whole percents down to
        STAMP_MIN_SHRINK, until it slams in from STAMP_TARGET_POP, and never
        to a place that hides more of the move (Wall Game Director,
        2026-10-29: "WALLED" on 8Fro ply 12 slammed from 1.06x; choice B,
        so every stamp keeps the same centre zoom). At the floor it keeps
        what it reached; under STAMP_FLAT_POP the lint still notes it.
      */
      const full = spotOn(ev.ply, 1);
      let shrink = 1;
      let spot = full;
      if (full.pop < STAMP_TARGET_POP) {
        for (let k = 99; k >= STAMP_MIN_SHRINK * 100 - 1e-9; k -= 1) {
          const s = spotOn(ev.ply, k / 100);
          if (s.covered > full.covered + 1e-9 || s.pop <= spot.pop) continue;
          shrink = k / 100;
          spot = s;
          if (s.pop >= STAMP_TARGET_POP) break;
        }
      }
      /*
        For a flat slam, the nearest ply within STAMP_NEARBY_PLIES where the
        same word hides none of its move and slams in fully, so the beat can
        move there without trial renders (Wall Game Director, 2026-10-29).
        A trap only goes where its walls are already on the board (as
        validateEdl requires), and only where the page drew the board.
      */
      const placed = (ply) =>
        ev.kind !== "trap" ||
        ev.walls.every((w) =>
          history
            .slice(0, ply + 1)
            .some((h) => String(h.notation).split(".").includes(w)),
        );
      const nearby = () => {
        for (let d = 1; d <= STAMP_NEARBY_PLIES; d += 1) {
          for (const ply of [ev.ply - d, ev.ply + d]) {
            if (ply < 0 || !pawnSpots.has(ply + 1) || !placed(ply)) continue;
            const s = spotOn(ply, 1);
            if (s.covered <= 0.01 && s.pop >= STAMP_FLAT_POP) {
              return { ply, ...s };
            }
          }
        }
        return null;
      };
      const better = spot.pop < STAMP_FLAT_POP ? nearby() : null;
      stampSpots.set(ev, { at: spot.at, fit: fit * shrink, pop: spot.pop });
      stampLints.set(ev, {
        covers:
          spot.covered > 0.01
            ? `the ${ev.kind} word "${ev.text}" covers ${spot.covered.toFixed(2)} cells of the move: no band of the board is free of it`
            : null,
        // Wall Game Director, 2026-10-29: so a flat slam is seen without
        // watching, and the beat can move to another ply.
        flat:
          spot.pop < STAMP_FLAT_POP
            ? `the ${ev.kind} word "${ev.text}" slams in from only ${spot.pop.toFixed(2)}x, so it looks flat: a pawn or wall is at its edge; ${better ? `on ply ${better.ply} it would slam in from ${better.pop.toFixed(2)}x (${better.band} of the board)` : `no ply within ${STAMP_NEARBY_PLIES} does better`}`
            : null,
      });
      log(
        `${ev.kind} "${ev.text}" on ply ${ev.ply}: ${spot.band} of the board at ${(fit * shrink).toFixed(2)} size${shrink < 1 ? ` (shrunk to ${Math.round(shrink * 100)}% to slam, from ${full.pop.toFixed(2)}x at full size)` : ""}, over ${spot.covered.toFixed(2)} cells of the move, slams in from ${spot.pop.toFixed(2)}`,
      );
    }
  }

  /**
   * Whether a ply shows who speaks a voice sound (meme-sounds.mjs
   * VOICE_FAMILIES): a zoom, a mark on a cell where a pawn stands after the
   * move, or a cut-out (a reactor, a seat's portrait) on that ply (Nil,
   * 2026-10-29: "zoom on the mouse so it's clear who is talking").
   */
  const speakerShown = (plyIndex) => {
    const pawnsAfter = new Set(
      boardPawns(REPLAYED.states[plyIndex + 1].pawns).map((p) =>
        termOfCell(p.cell),
      ),
    );
    return EVENTS.some(
      (e) =>
        e.ply === plyIndex &&
        (e.kind === "zoom" ||
          (e.kind in MARK_SECONDS && pawnsAfter.has(e.cell)) ||
          (e.kind === "overlay" &&
            PORTRAIT_DRAWS.includes(OVERLAYS[e.asset].draw))),
    );
  };

  /**
   * A voice needs its speaker on screen (DIRECTOR.md): a zoom, a mark on a
   * pawn or a portrait cut-out on the ply. An explain's walk is not a
   * speaker (Wall Game PM, 2026-10-29), so it does not count. Only events
   * are linted: the two slot sounds (vsSound on the VS card, finishSound
   * on the ending) have no ply and no speaker, so a voice there is the
   * director's choice and is not checked (VR1's note).
   */
  const lintVoice = (ev, plyIndex) => {
    if (!ev.sound || !isVoice(ev.sound)) return;
    if (speakerShown(plyIndex)) return;
    fault(
      "voice-no-speaker",
      plyIndex,
      `the voice ${ev.sound} on ply ${plyIndex} has no speaker on screen: add a zoom, a mark on the speaking pawn or a cut-out on this ply`,
    );
  };

  /**
   * One frame of an after-landing EDL effect, `t` seconds (frame `i`) into
   * its `seconds`, as the stage state it adds to the position.
   */
  const momentState = (ev, ply, t, seconds, i) => {
    if (ev.kind === "stamp") {
      return t < STAMP_LAND_AT
        ? {}
        : {
            midStamp: {
              text: ev.text,
              t: t - STAMP_LAND_AT,
              seconds: seconds - STAMP_LAND_AT,
              ...stampSpots.get(ev),
            },
          };
    }
    if (ev.kind === "race") {
      // A number that waited for the flash pops with it.
      const tick = raceTicksInFlash ? t : undefined;
      return { race: { ...raceHud(ply, tick), flash: t } };
    }
    if (ev.kind === "path") {
      const { player, walks } = PATHS.get(ev);
      const lastFrom = lastWalkFrom(ev);
      const span01 = (x) => Math.max(0, Math.min(1, x));
      return {
        path: {
          cell: GRID.pitchX,
          lines: walks.map(({ cells, points, cut }, k) => {
            const last = k === walks.length - 1;
            const from = last ? lastFrom : 0;
            const fadeAt = last ? seconds - WALK_FADE_SECONDS : lastFrom;
            return {
              hex: side(player).hex,
              cells,
              points,
              cut,
              steps: points.length - 1,
              drawn: span01((t - from) / walkDrawSeconds(points)),
              alpha: 1 - span01((t - fadeAt) / WALK_FADE_SECONDS),
            };
          }),
        },
      };
    }
    if (ev.kind === "plant") {
      return {
        trap: {
          t,
          fade:
            1 -
            Math.max(
              0,
              Math.min(
                1,
                (t - (plantSeconds(ev) - PLANT_FADE_SECONDS)) /
                  PLANT_FADE_SECONDS,
              ),
            ),
          ...litWalls([ev.wall], ply),
        },
      };
    }
    if (ev.kind === "trap") {
      return {
        trap: { t, terms: ev.walls, ...litWalls(ev.walls, ply) },
        midStamp:
          t >= TRAP_STAMP_AT
            ? {
                text: ev.text,
                t: t - TRAP_STAMP_AT,
                seconds: seconds - TRAP_STAMP_AT,
                ...stampSpots.get(ev),
              }
            : undefined,
      };
    }
    if (ev.kind === "knock") {
      const knock = KNOCKS.get(ev);
      // A knock-standoff fault stops the render before its shoot.
      if (!knock) return {};
      const hits = SOUND_HITS[ev.sound].map((h) => h + KNOCK_RUN_UP);
      const flash = Math.max(
        0,
        ...hits.map((h) => {
          const d = t - h;
          if (d >= -KNOCK_FLASH_IN && d < 0) return 1 + d / KNOCK_FLASH_IN;
          if (d >= 0 && d < KNOCK_FLASH_SECONDS) {
            return 1 - d / KNOCK_FLASH_SECONDS;
          }
          return 0;
        }),
      );
      return {
        beat: {
          kind: "knock",
          board: fileUrl(boardFrames[ply]),
          cell: cellAtTerm(knock.cat),
          size: GRID.pitchX,
          cellSize: GRID.cellX,
          ...shakenPawn(ev, knock.cat),
          under: cellColours.get(ev),
          side: "up",
          t,
          hits,
          dir: knock.dir,
        },
        trap: { t, lit: true, fade: flash, ...litWalls([ev.wall], ply) },
      };
    }
    const mark = markState(ev, ply, fxSides.get(ev));
    if (mark.beat) return { beat: { ...mark.beat, t } };
    const cellFx = { ...mark.cellFx, t };
    if (ev.kind !== "blunder") return { cellFx };
    const shake = Math.max(0, 1 - t / BLUNDER_SHAKE_SECONDS);
    return {
      cellFx,
      flash: 0.5 * Math.max(0, 1 - t / BLUNDER_FLASH_SECONDS),
      shake: 0.8 * shake * shake,
      shakePhase: i,
    };
  };

  /**
   * A freeze (edl.mjs), BEFORE the move of `plyIndex` lands: the position
   * before it goes grey and the camera pushes in on the move's cell (or on
   * the event's `frame`), holds, goes back out as the grey fades, and the
   * whole board settles; then the move lands (camera-beats.mjs freezeCamera,
   * C101: it used to cut in, zoomed out, with the walls). Its sound starts
   * with it.
   */
  const playFreeze = async (ply, plyIndex) => {
    const ev = eventsAt(plyIndex).find((e) => e.kind === "freeze");
    if (!ev) return;
    const at = cellOfPly(plyIndex);
    if (!at) {
      throw new Error(`ply ${plyIndex} names no cell for its freeze to frame`);
    }
    const start = elapsed;
    if (ev.sound) cueEvent(meme(ev.sound), ev);
    const z = frameZoom(ev.frame ?? [termOfCell(at)], FREEZE_SCALE, {
      boards: [ply - 1],
      label: `freeze on ply ${plyIndex}`,
      report: (kind, m) => fault(kind, plyIndex, m),
    });
    const frames = freezeCamera({
      scale: z.scale,
      push: FREEZE_PUSH,
      hold: ev.holdSeconds,
      out: ZOOM_OUT,
      fps: FPS,
      settle: Math.max(CAMERA_SETTLE_SECONDS, leadSeconds(plyIndex)),
    });
    const mid = Math.round((FREEZE_PUSH + ev.holdSeconds / 2) * FPS);
    for (const [i, f] of frames.entries()) {
      if (i === mid) {
        stillNext = { ply: plyIndex, kind: "freeze", sound: ev.sound ?? null };
      }
      // The position before the move can close a fastForward range; the
      // freeze is a slow moment all the same, so it shows no speed tag.
      await emit(
        playState(ply - 1, {
          ...(f.phase === "settle"
            ? {}
            : {
                zoom: { ...z, scale: f.scale },
                freeze: { t: f.t, fade: f.fade },
              }),
          fastForward: null,
        }),
        1 / FPS,
        { kind: "freeze", ply: plyIndex, hand: f.phase === "settle" },
      );
    }
    spanOf(ev, start);
  };

  /**
   * An explain (edl.mjs), around the move of `plyIndex`: the hunter's old
   * walk draws on the position before the move, with a tick a step; the
   * move lands with its walls and its pawns' steps glowing (the trap's
   * glow); the old walk stays as a ghost while the new one draws and holds.
   * An old walk of 1 step (the hunter next to its prey) shows no line: a
   * "1" badge does not read as a path (Nil, 2026-10-30, C17), so the move
   * lands with its glow, and then the new walk draws.
   * The whole board stays in view. The ply's other events follow. Faults:
   * the script's `expect` against the game (explain-mismatch), and a change
   * too small to show (explain-flat).
   */
  const playExplain = async (ply, plyIndex, ev) => {
    const f = EXPLAINS.get(ev);
    const start = elapsed;
    lintVoice(ev, plyIndex);
    const [was, now] = f.steps;
    const said = [];
    if (ev.expect?.before !== undefined && ev.expect.before !== was) {
      said.push(`${ev.expect.before} steps before, the game has ${was}`);
    }
    if (ev.expect?.after !== undefined && ev.expect.after !== now) {
      said.push(`${ev.expect.after} steps after, the game has ${now}`);
    }
    const sameWalls = (a, b) =>
      a.length === b.length && a.every((w) => b.includes(w));
    /*
      The walls that glow: all the move placed, or only those the list
      names, when they alone make the change (Wall Game Director,
      2026-11-01: X-TQBFZA ply 21, >b5 >e2, where >b5 changes no walk).
      The proof: with the move's other walls taken out, the hunter's walk
      after the move is still as long.
    */
    const named = ev.expect?.walls ?? null;
    const others =
      named && named.every((w) => f.walls.includes(w))
        ? f.walls.filter((w) => !named.includes(w))
        : null;
    let glowing = f.walls;
    if (named && others && others.length > 0 && named.length > 0) {
      const state = REPLAYED.states[plyIndex + 1];
      const grid = others.reduce((g, t) => gridWithout(g, t), state.grid);
      const alone = Math.min(
        ...huntsFor(state.config.variant)
          .filter((h) => h.hunter.player === f.player)
          .map((h) => huntPath(grid, state.pawns, h).length - 1),
      );
      if (alone === now) {
        glowing = named;
      } else {
        said.push(
          `walls ${named.join(" ")} alone make ${seatColors[f.player]}'s walk ${alone}, not ${now}: the move's ${others.join(" ")} makes part of the change, so name it too`,
        );
      }
    } else if (named && !sameWalls(named, f.walls)) {
      said.push(
        `walls ${named.join(" ") || "none"}, the move places ${f.walls.join(" ") || "none"}`,
      );
    }
    if (said.length > 0) {
      fault(
        "explain-mismatch",
        plyIndex,
        `the explain on ply ${plyIndex} expects ${seatColors[f.player]}: ${said.join("; ")}`,
      );
    }
    if (Math.abs(now - was) < EXPLAIN_MIN_CHANGE) {
      fault(
        "explain-flat",
        plyIndex,
        `the explain on ply ${plyIndex} shows ${seatColors[f.player]}'s steps going from ${was} to ${now}; it has little to show under a change of ${EXPLAIN_MIN_CHANGE}`,
      );
    }
    const hex = side(f.player).hex;
    const span01 = (x) => Math.max(0, Math.min(1, x));
    const line = (walk, drawn, alpha) => ({
      hex,
      cells: walk.cells,
      points: walk.points,
      steps: walk.points.length - 1,
      drawn,
      alpha,
    });
    const lit = litWalls(glowing, ply);
    const glow = (t) => ({ t, ...lit });
    const oldWalk = was > 1;
    // 1. The old walk, on the position before the move.
    const drawBefore = walkDrawSeconds(f.before.points);
    if (oldWalk) cueWalkTicks(f.before.points, start, { fromStart: true });
    const beforeFrames = oldWalk
      ? Math.round((drawBefore + EXPLAIN_BEFORE_REST_SECONDS) * FPS)
      : 0;
    for (let i = 0; i < beforeFrames; i += 1) {
      if (i === beforeFrames - 1) {
        stillNext = { ply: plyIndex, kind: "explain-before", sound: null };
      }
      // The position before the move can close a fastForward range; the
      // explain is a slow moment all the same, so it shows no speed tag.
      await emit(
        playState(ply - 1, {
          path: {
            cell: GRID.pitchX,
            lines: [line(f.before, span01(i / FPS / drawBefore), 1)],
          },
          fastForward: null,
        }),
        1 / FPS,
        // The old walk is drawn and rests: a hand may come in.
        { kind: "explain", ply: plyIndex, hand: i / FPS >= drawBefore },
      );
    }
    /*
      Until the new walk is drawn, the counter keeps the old numbers, and
      so does the caption: a payoff from this ply ("1 to 13") shows with
      the counter's new number, not 1.5 s before it (Wall Game Director,
      2026-10-30: a4wv and lQeZ).
    */
    const beforeNumbers = {
      race: raceHud(ply - 1),
      caption: wallz ? captionAt(ply - 1) : "",
    };
    /*
      1b. The build-up (edl.mjs `buildUp`; Nil, 2026-11-01: "with
      anticipation and slow zoom maybe"): the camera pushes in slowly on
      the position before the move, the old walk drawn, with no sound.
    */
    const build = ev.buildUp
      ? frameZoom(ev.buildUp.frame, ev.buildUp.scale, {
          boards: [ply - 1, ply],
          drift: ZOOM_DRIFT,
          label: `build-up zoom on ply ${plyIndex}`,
          report: (kind, m) => fault(kind, plyIndex, m),
        })
      : null;
    /*
      An overlay at "build" (Wall Game Director, 2026-11-13: gs-math on
      the human's cat) opens as the push starts; the push stretches over
      the time it shows (at least buildUp.seconds), and the camera goes
      fully back out (BUILD_OUT_SECONDS) before the move lands, so the move
      lands on the whole board.
    */
    const buildOverlays = build ? timedOverlays(plyIndex, "build") : [];
    if (build) {
      buildOverlays.forEach(openOverlay);
      const buildLive = buildOverlays.length ? liveOverlay() : null;
      const push = Math.max(
        Math.round(ev.buildUp.seconds * FPS),
        buildLive?.end == null
          ? 0
          : Math.ceil((buildLive.end - elapsed) * FPS - 1e-6),
      );
      const out = buildOverlays.length
        ? Math.round(BUILD_OUT_SECONDS * FPS)
        : 0;
      for (let i = 0; i < push + out; i += 1) {
        const x = i < push ? (i + 1) / push : 1 - (i + 1 - push) / out;
        const scale = 1 + (build.scale - 1) * x * x * (3 - 2 * x);
        await emit(
          playState(ply - 1, {
            zoom: { ...build, scale },
            path: {
              cell: GRID.pitchX,
              lines: oldWalk ? [line(f.before, 1, 1)] : [],
            },
            fastForward: null,
          }),
          1 / FPS,
          { kind: "explain", ply: plyIndex },
        );
      }
      // Back out for an overlay at "build": the whole board settles before
      // the move lands (camera-beats.mjs, C101).
      if (buildOverlays.length) {
        await emit(
          playState(ply - 1, {
            path: {
              cell: GRID.pitchX,
              lines: oldWalk ? [line(f.before, 1, 1)] : [],
            },
            fastForward: null,
          }),
          Math.max(CAMERA_SETTLE_SECONDS, leadSeconds(plyIndex)),
          { kind: "explain", ply: plyIndex, hand: true },
        );
      } else {
        // The camera holds still in the zoom while the turn lands.
        await emit(
          playState(ply - 1, {
            zoom: { ...build, scale: build.scale },
            path: {
              cell: GRID.pitchX,
              lines: oldWalk ? [line(f.before, 1, 1)] : [],
            },
            fastForward: null,
          }),
          leadSeconds(plyIndex),
          { kind: "explain", ply: plyIndex, hand: true },
        );
      }
    }
    // With an overlay at "build" the camera is already out.
    const landIn = buildOverlays.length ? null : build;
    // 2. The move lands; its walls and its pawns' steps glow. An overlay
    // at "land" opens with it, and the new walk waits until it closes;
    // the build-up's camera goes back out meanwhile (unless it is out
    // already: an overlay at "build").
    land(plyIndex);
    // The hand lets go and leaves before the walls glow.
    if (handSeconds(plyIndex) > 0) {
      await emit(
        playState(ply, {
          ...(landIn ? { zoom: { ...landIn, scale: landIn.scale } } : {}),
          ...beforeNumbers,
          path: {
            cell: GRID.pitchX,
            lines: oldWalk ? [line(f.before, 1, EXPLAIN_GHOST)] : [],
          },
        }),
        HAND_OUT,
        { kind: "explain", ply: plyIndex, hand: true },
      );
    }
    const landed = elapsed;
    timedOverlays(plyIndex, "land").forEach(openOverlay);
    const landLive = timedOverlays(plyIndex, "land").length
      ? liveOverlay()
      : null;
    const landFrames = Math.max(
      Math.round(EXPLAIN_LAND_SECONDS * FPS),
      landLive?.end == null
        ? 0
        : Math.ceil((landLive.end - elapsed) * FPS - 1e-6),
    );
    // The move lands inside the build-up's zoom; the camera holds, then
    // goes back out (camera-beats.mjs, C101: it went out from the landing's
    // own frame).
    const landScales = landIn
      ? buildLandingScales({
          scale: landIn.scale,
          frames: landFrames,
          out: BUILD_OUT_SECONDS,
          fps: FPS,
        })
      : null;
    for (let i = 0; i < landFrames; i += 1) {
      const out = landIn ? { zoom: { ...landIn, scale: landScales[i] } } : {};
      await emit(
        playState(ply, {
          ...out,
          // The counter keeps the old numbers until the new walk draws, so
          // it never disagrees with the walk's own number (Wall Game PM,
          // 2026-10-29).
          ...beforeNumbers,
          trap: glow(i / FPS),
          path: {
            cell: GRID.pitchX,
            lines: oldWalk ? [line(f.before, 1, EXPLAIN_GHOST)] : [],
          },
        }),
        1 / FPS,
        { kind: "explain", ply: plyIndex },
      );
    }
    // 3. The new walk draws over the ghost of the old one, and holds.
    const drawAfter = walkDrawSeconds(f.after.points);
    cueWalkTicks(f.after.points, elapsed, { fromStart: true });
    // The explain's sound is the reaction to the new number: it plays as
    // the new walk is fully drawn and the counter shows its steps.
    if (ev.sound) cueEvent(meme(ev.sound), ev, elapsed + drawAfter);
    let afterSeconds = drawAfter + EXPLAIN_AFTER_HOLD_SECONDS;
    let afterFrames = Math.round(afterSeconds * FPS);
    const drawnAt = Math.round(drawAfter * FPS);
    for (let i = 0; i < afterFrames; i += 1) {
      const t = i / FPS;
      // An overlay at "walk" opens as the new walk is drawn and its
      // number shows, and the walk stays up until it closes, so the
      // reaction plays over what it reacts to (Wall Game Director,
      // 2026-11-01, as "land" holds the landing).
      if (i === drawnAt && timedOverlays(plyIndex, "walk").length) {
        timedOverlays(plyIndex, "walk").forEach(openOverlay);
        const walkLive = liveOverlay();
        const until =
          walkLive?.end == null
            ? 0
            : i + Math.ceil((walkLive.end - elapsed) * FPS - 1e-6);
        if (until > afterFrames) {
          afterFrames = until;
          afterSeconds = until / FPS;
        }
      }
      if (i === Math.round((drawAfter + 0.2) * FPS)) {
        stillNext = {
          ply: plyIndex,
          kind: "explain-after",
          sound: ev.sound ?? null,
        };
      }
      const fade =
        1 -
        span01((t - (afterSeconds - WALK_FADE_SECONDS)) / WALK_FADE_SECONDS);
      await emit(
        playState(ply, {
          // The counter ticks as the new walk is drawn and shows its own
          // number, so the two never disagree.
          ...(t < drawAfter
            ? beforeNumbers
            : { race: raceHud(ply, t - drawAfter) }),
          trap: glow(elapsed - landed),
          path: {
            cell: GRID.pitchX,
            lines: [
              ...(oldWalk ? [line(f.before, 1, EXPLAIN_GHOST * fade)] : []),
              line(f.after, span01(t / drawAfter), fade),
            ],
          },
        }),
        1 / FPS,
        { kind: "explain", ply: plyIndex },
      );
    }
    spanOf(ev, start);
  };

  /**
   * A callback explain (edl.mjs "explain" with `callback`) on the move of
   * `plyIndex`: the move lands and the counter ticks; then, on the position
   * after it, the old wall fades out and the hunter's walk without it
   * draws (no line for a walk of 1 step: Nil, 2026-10-30, C17); the wall
   * fades back in with the trap's glow, and the real walk draws over the
   * ghost of the other one, cut where the wall stops it (onBoard). Faults:
   * the script's `expect` (explain-mismatch), a change too small to show
   * (explain-flat), and the joints and page marks the old spot cannot
   * stand in for (callback-joint, callback-cover).
   */
  const playCallback = async (ply, plyIndex, ev) => {
    const f = CALLBACKS.get(ev);
    const start = elapsed;
    lintVoice(ev, plyIndex);
    for (const m of f.faults.joint) fault("callback-joint", plyIndex, m);
    for (const m of f.faults.cover) fault("callback-cover", plyIndex, m);
    const [was, now] = f.steps;
    const said = [];
    if (ev.expect?.without !== undefined && ev.expect.without !== was) {
      said.push(
        `${ev.expect.without} steps without ${f.term}, the game has ${was}`,
      );
    }
    if (ev.expect?.with !== undefined && ev.expect.with !== now) {
      said.push(`${ev.expect.with} steps with it, the game has ${now}`);
    }
    if (said.length > 0) {
      fault(
        "explain-mismatch",
        plyIndex,
        `the callback explain on ply ${plyIndex} expects ${seatColors[f.player]}: ${said.join("; ")}`,
      );
    }
    if (Math.abs(now - was) < EXPLAIN_MIN_CHANGE) {
      fault(
        "explain-flat",
        plyIndex,
        `the callback explain on ply ${plyIndex} shows ${seatColors[f.player]}'s steps ${was} without ${f.term} and ${now} with it; it has little to show under a change of ${EXPLAIN_MIN_CHANGE}`,
      );
    }
    const hex = side(f.player).hex;
    const span01 = (x) => Math.max(0, Math.min(1, x));
    const line = (walk, drawn, alpha) => ({
      hex,
      cells: walk.cells,
      points: walk.points,
      steps: walk.points.length - 1,
      drawn,
      alpha,
    });
    const erase = (a) => ({
      a,
      wall: f.term,
      old: fileUrl(boardFrames[f.erase.oldBoard]),
      cur: fileUrl(boardFrames[ply]),
      box: f.erase.box,
      caps: f.erase.caps,
    });
    const frames = (seconds) => Math.round(seconds * FPS);
    const meta = { kind: "explain", ply: plyIndex };
    // 1. The move lands, as any move, and the counter ticks.
    land(plyIndex);
    for (let i = 0; i < frames(CALLBACK_LAND_SECONDS); i += 1) {
      await emit(
        playState(ply, { race: raceHud(ply, i / FPS) }),
        1 / FPS,
        meta,
      );
    }
    /*
      The wall's own click as it goes, low and soft, and as it comes back:
      the board is still while it changes, and a walk of 1 step ticks
      nothing (a silence of 1.8 s on 2Xnv0iiY ply 37, 2026-10-31).
    */
    const wallClick = (rate, step) => ({
      name: "wall",
      file: join(AUDIO_DIR, "wall.wav"),
      rate,
      gain: SITE_VOLUMES.wall * MOVE_GAIN * step,
    });
    cue(wallClick(0.75, SETTLE_STEP), "tick");
    // 2. The old wall fades out.
    for (let i = 0; i < frames(CALLBACK_FADE_SECONDS); i += 1) {
      await emit(
        playState(ply, {
          erase: erase(easeInOut((i + 1) / frames(CALLBACK_FADE_SECONDS))),
        }),
        1 / FPS,
        meta,
      );
    }
    /*
      While the wall is gone the counter shows the counts without it,
      ticking to them, and as it comes back it ticks back to the game's
      (Wall Game PM and Video Reviewer 1, 2026-11-01: the frame showed the
      board without the wall and the count with it).
    */
    const withHud = raceHud(ply);
    const withoutHud = (t) =>
      withHud && {
        ...withHud,
        a: {
          ...withHud.a,
          n: f.withoutSteps[redSeat],
          changed: f.withoutSteps[redSeat] !== withHud.a.n,
        },
        b: {
          ...withHud.b,
          n: f.withoutSteps[blueSeat],
          changed: f.withoutSteps[blueSeat] !== withHud.b.n,
        },
        t,
      };
    const backHud = (t) =>
      withHud && {
        ...withHud,
        a: { ...withHud.a, changed: f.withoutSteps[redSeat] !== withHud.a.n },
        b: { ...withHud.b, changed: f.withoutSteps[blueSeat] !== withHud.b.n },
        t,
      };
    // 3. The walk without it, on the board without it.
    const [walkNo, walkYes] = f.walks;
    const gone = elapsed;
    const drawn = was > 1;
    const drawNo = walkDrawSeconds(walkNo.points);
    if (drawn) cueWalkTicks(walkNo.points, elapsed, { fromStart: true });
    const goneFrames = frames(
      drawn ? drawNo + EXPLAIN_BEFORE_REST_SECONDS : CALLBACK_GONE_SECONDS,
    );
    for (let i = 0; i < goneFrames; i += 1) {
      if (i === goneFrames - 1) {
        stillNext = { ply: plyIndex, kind: "callback-without", sound: null };
      }
      await emit(
        playState(ply, {
          race: withoutHud(elapsed - gone),
          erase: erase(1),
          path: {
            cell: GRID.pitchX,
            lines: drawn ? [line(walkNo, span01(i / FPS / drawNo), 1)] : [],
          },
        }),
        1 / FPS,
        meta,
      );
    }
    // 4. The wall comes back, glowing; the walk without it stays as a ghost.
    const lit = litWalls([f.term], ply);
    const back = elapsed;
    cue(wallClick(1, 1), "tick");
    const ghost = (alpha) =>
      drawn ? [line(walkNo, 1, EXPLAIN_GHOST * alpha)] : [];
    for (let i = 0; i < frames(CALLBACK_FADE_SECONDS); i += 1) {
      await emit(
        playState(ply, {
          erase: erase(1 - easeInOut((i + 1) / frames(CALLBACK_FADE_SECONDS))),
          race: backHud(elapsed - back),
          trap: { t: elapsed - back, ...lit },
          path: { cell: GRID.pitchX, lines: ghost(1) },
        }),
        1 / FPS,
        meta,
      );
    }
    // 5. The real walk draws over the ghost, and holds.
    const drawYes = walkDrawSeconds(walkYes.points);
    cueWalkTicks(walkYes.points, elapsed, { fromStart: true });
    if (ev.sound) cueEvent(meme(ev.sound), ev, elapsed + drawYes);
    const afterSeconds = drawYes + EXPLAIN_AFTER_HOLD_SECONDS;
    const afterFrames = frames(afterSeconds);
    for (let i = 0; i < afterFrames; i += 1) {
      const t = i / FPS;
      if (i === frames(drawYes + 0.2)) {
        stillNext = {
          ply: plyIndex,
          kind: "callback-with",
          sound: ev.sound ?? null,
        };
      }
      const fade =
        1 -
        span01((t - (afterSeconds - WALK_FADE_SECONDS)) / WALK_FADE_SECONDS);
      await emit(
        playState(ply, {
          race: backHud(elapsed - back),
          trap: { t: elapsed - back, ...lit },
          path: {
            cell: GRID.pitchX,
            lines: [...ghost(fade), line(walkYes, span01(t / drawYes), fade)],
          },
        }),
        1 / FPS,
        meta,
      );
    }
    spanOf(ev, start);
  };

  /**
   * A lead zoom (edl.mjs "lead": true), around the move of `plyIndex`: the
   * camera pushes in on `frame` over the position before the move, in
   * colour; the move lands inside the zoom with its click and the zoom's
   * sound (Nil, 2026-10-26: "the bye right as it moves would be the best
   * narrative"), the race counter ticks, and the camera holds and lets go.
   * The ply's other events and its rest follow, as for any move.
   */
  /**
   * A flashback (edl.mjs "flashback"): the move lands; the board plays
   * back to the position before ev.toPly under a VHS look, turning sepia;
   * that move's walls land again in their colour, ev.wall with a plant's
   * glow; the board plays forward to now, its colour back; then ev.wall
   * glows on this board. Every frame shows a real position, so the
   * counters and the strip follow it; the caption holds the setup until
   * the glow now, and no speed tag shows.
   */
  /**
   * The puzzle ending (edl.mjs puzzle), after the ending holds and its bar
   * closes: "<< REWIND" plays the board back from the last position to the
   * puzzle's, turning sepia under the flashback's VHS look, with rewind-1;
   * then the position holds in full colour with no other words (no
   * counters, no caption: Nil, 2026-11-22, C80, "remove other copy that's
   * not relevant to the puzzle"): "What would you do as Red?" at the
   * action (Nil, 2026-12-05, C92: "i missed it cuz im not looking up
   * there"): large over the dimmed board, then at the board's edge
   * (puzzleAskEdge; stage.html paintAsk), the caption's place empty; the
   * side's name in its colour, and the puzzle's call
   * to action in the badge, popping and then breathing as the GG card's.
   * The board is plain: no ring, no last-move arrow, no lit walls (Nil,
   * 2026-11-27: "Just show a normal board without extra effects"). The hold lasts
   * PUZZLE_HOLD_SECONDS, or the reading time of its words, fully shown;
   * the loop tail's flash comes after it. The counters follow the
   * positions of the rewind. The hold has no sound of its own: the silence rules
   * leave it out (Wall Game Director, 2026-11-22).
   */
  const playPuzzle = async (ply, plyIndex) => {
    const start = elapsed;
    const frames = (seconds) => Math.round(seconds * FPS);
    const meta = { kind: "puzzle-rewind", ply: plyIndex };
    // The caption the video ended on holds through the rewind, but a bar
    // emptied it, and it stays empty after the bar (never two captions at
    // once: Nil, 2026-12-05, C92; Wall Game Director, 2026-12-05, 3itY: a
    // caption that came back for 1 s after the bar).
    const caption = wallz && !barAt(plyIndex) ? captionAt(ply) : "";
    cue(meme(REWIND_SOUND), "puzzle", { at: elapsed });
    const back = frames(FLASHBACK_REWIND_SECONDS);
    for (let i = 0; i < back; i += 1) {
      const f = (i + 1) / back;
      if (i === Math.floor(back / 2)) {
        stillNext = {
          ply: plyIndex,
          kind: "puzzle-rewind",
          sound: REWIND_SOUND,
        };
      }
      const b = Math.round(ply - (ply - PUZZLE.board) * easeInOut(f));
      await emit(
        playState(b, {
          caption,
          fastForward: null,
          flashback: { sepia: f, label: "<< REWIND", t: elapsed - start },
        }),
        1 / FPS,
        meta,
      );
    }
    const words = `${PUZZLE.text} ${PUZZLE.cta}`;
    const ask = { ...PUZZLE.ask, hex: side(PUZZLE.mover).hex };
    const hold = Math.max(
      PUZZLE_HOLD_SECONDS,
      readingSeconds({}, words) + TEXT_TIMING.overlayPop,
    );
    puzzleQuiet = [elapsed, null];
    // The position without the arrow of the move before it (Nil, C87). A board
    // with no plain picture has no arrow: walls alone led to it.
    const holdBoard =
      TURN_BOARDS?.plain[PUZZLE.board] ?? boardFrames[PUZZLE.board];
    const holdFrames = frames(hold);
    for (let i = 0; i < holdFrames; i += 1) {
      const t = i / FPS;
      if (i === frames(1.0)) {
        stillNext = { ply: plyIndex, kind: "puzzle-hold", sound: null };
      }
      await emit(
        playState(PUZZLE.board, {
          // The question is at the action, so the caption's place is empty
          // (never two captions at once: Nil, 2026-12-05, C92).
          caption: "",
          fastForward: null,
          board: fileUrl(holdBoard),
          puzzle: {
            cta: PUZZLE.cta,
            t,
            ask: wallz ? ask : null,
            at: wallz ? { edge: puzzleAskEdge } : null,
          },
        }),
        1 / FPS,
        { kind: "puzzle-hold", ply: plyIndex },
      );
    }
    puzzleQuiet[1] = elapsed;
    log(
      `puzzle ${PUZZLE.n}: rewind to the position before ply ${PUZZLE.ply} at ${start.toFixed(2)} s, held ${hold.toFixed(1)} s (move ${PUZZLE.move}, ${seatColors[PUZZLE.mover]} to move)`,
    );
  };

  const playFlashback = async (ply, plyIndex, ev) => {
    const start = elapsed;
    const meta = { kind: "flashback", ply: plyIndex };
    const frames = (seconds) => Math.round(seconds * FPS);
    const hold = { caption: CAPTION, fastForward: null };
    const vhs = (sepia, label) => ({
      flashback: { sepia, label, t: elapsed - start },
    });
    // The position before the old move, and after it.
    const before = ev.toPly;
    const after = ev.toPly + 1;
    // 1. The move lands, as any move, and the counter ticks.
    land(plyIndex);
    const landFrames = frames(ev.holdSeconds ?? FLASHBACK_LAND_SECONDS);
    for (let i = 0; i < landFrames; i += 1) {
      await emit(
        playState(ply, { ...hold, race: raceHud(ply, i / FPS) }),
        1 / FPS,
        { ...meta, hand: true },
      );
    }
    // 2. REWIND: back through every position to the one before the move.
    if (ev.sound) cueEvent(meme(ev.sound), ev);
    const back = frames(FLASHBACK_REWIND_SECONDS);
    for (let i = 0; i < back; i += 1) {
      const f = (i + 1) / back;
      if (i === Math.floor(back / 2)) {
        stillNext = { ply: plyIndex, kind: "flashback-rewind", sound: null };
      }
      const b = Math.round(ply - (ply - before) * easeInOut(f));
      await emit(
        playState(b, { ...hold, ...vhs(f, "<< REWIND") }),
        1 / FPS,
        meta,
      );
    }
    // 3. THE PAST: "MOVE N"; the move's walls land again in their colour.
    // N is the number wallgame.io's move list shows for that move (a move
    // is a pair of plies: use-game-page-controller's formattedHistory), so
    // a viewer who opens the game finds it under the same number.
    const label = `MOVE ${Math.ceil(history[ev.toPly].index / 2)}`;
    for (let i = 0; i < frames(FLASHBACK_PAST_BEFORE_SECONDS); i += 1) {
      await emit(
        playState(before, { ...hold, ...vhs(1, label) }),
        1 / FPS,
        meta,
      );
    }
    const terms = String(history[ev.toPly].notation ?? "")
      .split(".")
      .filter((t) => t.startsWith(">") || t.startsWith("^"));
    const lit = {
      ...litWalls(terms, after),
      plain: terms.map((t) => t !== ev.wall),
    };
    const from = evalStripAt(before);
    const to = evalStripAt(after);
    const landed = elapsed;
    const past = frames(FLASHBACK_PAST_SECONDS - FLASHBACK_PAST_BEFORE_SECONDS);
    for (let i = 0; i < past; i += 1) {
      const t = i / FPS;
      if (i === frames(0.5)) {
        stillNext = { ply: plyIndex, kind: "flashback-past", sound: null };
      }
      await emit(
        playState(after, {
          ...hold,
          ...vhs(1, label),
          trap: { t: elapsed - landed, ...lit },
          evalStrip: to && {
            ...to,
            x:
              from.x +
              (to.x - from.x) * easeInOut(Math.min(1, t / EVAL_MOVE_SECONDS)),
            swing: null,
          },
        }),
        1 / FPS,
        meta,
      );
    }
    // 4. FORWARD: on to now, the colour coming back, with its whir; the
    // old walls' light goes out as the board moves on.
    if (ev.forwardSound) cueEvent(meme(ev.forwardSound), ev);
    const fwd = frames(FLASHBACK_FORWARD_SECONDS);
    for (let i = 0; i < fwd; i += 1) {
      const f = (i + 1) / fwd;
      const b = Math.round(after + (ply - after) * easeInOut(f));
      await emit(
        playState(b, {
          ...hold,
          ...vhs(1 - f, i === fwd - 1 ? null : ">>"),
          trap:
            f < 0.3 ? { t: elapsed - landed, fade: 1 - f / 0.3, ...lit } : null,
        }),
        1 / FPS,
        meta,
      );
    }
    // 5. NOW: the wall glows on this board, with its sound, as a plant's.
    if (ev.nowSound) cueEvent(meme(ev.nowSound), ev);
    const glow = litWalls([ev.wall], ply);
    for (let i = 0; i < frames(PLANT_SECONDS); i += 1) {
      const t = i / FPS;
      if (i === frames(0.3)) {
        stillNext = {
          ply: plyIndex,
          kind: "flashback-now",
          sound: ev.nowSound ?? null,
        };
      }
      await emit(
        playState(ply, {
          trap: {
            t,
            fade:
              1 -
              Math.max(
                0,
                Math.min(
                  1,
                  (t - (PLANT_SECONDS - PLANT_FADE_SECONDS)) /
                    PLANT_FADE_SECONDS,
                ),
              ),
            ...glow,
          },
        }),
        1 / FPS,
        meta,
      );
    }
    spanOf(ev, start);
  };
  /**
   * `pullOut` false: the zoom holds to its last frame and the ending cuts
   * in from it (intoEnding, below).
   */
  /**
   * A lead path (edl.mjs path "lead": true; Wall Game Director, 2026-12-05,
   * C92: 3itY's free catch shown before bro's cat walks away): the board
   * holds on the position before the move while the hunter's walk to its
   * target draws in dots with its steps, holds `holdSeconds`, and fades;
   * then the move lands as any move.
   */
  const playLeadPath = async (ply, plyIndex, ev) => {
    const start = elapsed;
    const { player, walks } = PATHS.get(ev);
    const [w] = walks;
    const draw = walkDrawSeconds(w.points);
    const fadeAt = draw + ev.holdSeconds;
    const frames = Math.round((fadeAt + WALK_FADE_SECONDS) * FPS);
    const span01 = (x) => Math.max(0, Math.min(1, x));
    // The path's sound starts as its dots start to draw (yZ87 vet F1,
    // 2026-12-13: scratch-1 on the ply-9 lead path was never cued).
    if (ev.sound) cueEvent(meme(ev.sound), ev);
    for (let i = 0; i < frames; i += 1) {
      const t = i / FPS;
      if (i === Math.round(fadeAt * FPS) - 1) {
        stillNext = { ply: plyIndex, kind: "path", sound: ev.sound ?? null };
      }
      await emit(
        playState(ply - 1, {
          fastForward: null,
          path: {
            cell: GRID.pitchX,
            lines: [
              {
                hex: side(player).hex,
                cells: w.cells,
                points: w.points,
                cut: w.cut,
                steps: w.points.length - 1,
                drawn: span01(t / draw),
                alpha: 1 - span01((t - fadeAt) / WALK_FADE_SECONDS),
              },
            ],
          },
        }),
        1 / FPS,
        { kind: "lead-path", ply: plyIndex },
      );
    }
    spanOf(ev, start);
  };

  /**
   * The steps of a lead zoom's move that its frame does not hold: on a last
   * move that catches, the other pawn's (edl.mjs checkEdlAgainstGame). They
   * walk first (TURN_STEPS), on the whole board; then the camera pushes in,
   * and the catch lands inside the zoom.
   */
  const stepsOutsideZoom = (plyIndex, ev) =>
    (TURN_STEPS[plyIndex] ?? []).filter((s) => !inLeadFrame(s, ev)).length;

  const playLeadZoom = async (ply, plyIndex, ev, { pullOut = true } = {}) => {
    const start = elapsed;
    // The push shows the board before the move, the hold the board after.
    const z = frameZoom(ev.frame, ev.scale, {
      boards: [ply - 1, ply],
      drift: ZOOM_DRIFT,
      label: `lead zoom on ply ${plyIndex}`,
      report: (kind, m) => fault(kind, plyIndex, m),
    });
    // The position before the move can close a fastForward range; the zoom
    // is a slow moment all the same, so it shows no speed tag. The camera
    // settles before the move lands (camera-beats.mjs, C101).
    const outside = stepsOutsideZoom(plyIndex, ev);
    const camera = leadPushCamera({
      scale: z.scale,
      push: LEAD_PUSH,
      fps: FPS,
      settle: Math.max(
        CAMERA_SETTLE_SECONDS,
        outside > 0
          ? turnSeconds(stepsOf(plyIndex) - outside, wallsOf(plyIndex).length)
          : leadSeconds(plyIndex),
      ),
    });
    if (outside > 0) {
      // The first step lands, and the camera waits as after any landing. One
      // frame more: planTurn keeps one of the position before.
      const rest = Math.round(CAMERA_SETTLE_SECONDS * FPS);
      const walk = Math.ceil(turnSeconds(outside, 0) * FPS - 1e-6) + 1;
      await emit(
        playState(ply - 1, { fastForward: null }),
        (walk + rest) / FPS,
        { kind: "hand", ply: plyIndex, hand: true },
      );
      zoomGaps.set(plyIndex, (rest + camera.length) / FPS);
    }
    for (const f of camera) {
      await emit(
        playState(ply - 1, {
          zoom: { ...z, scale: f.scale },
          fastForward: null,
        }),
        1 / FPS,
        {
          kind: "lead-zoom",
          ply: plyIndex,
          hand: f.phase === "settle" || outside > 0,
        },
      );
    }
    land(plyIndex);
    if (ev.sound) cueEvent(meme(ev.sound), ev);
    const frames = Math.round(
      (ev.holdSeconds + (pullOut ? ZOOM_OUT : 0)) * FPS,
    );
    const zoomFor = (t) => ({
      ...z,
      scale: zoomAt(ZOOM_IN + t, z.scale, ev.holdSeconds),
    });
    const stillAt = Math.round(LEAD_STILL_AT * FPS);
    for (let i = 0; i < frames; i += 1) {
      if (i === stillAt) {
        stillNext = { ply: plyIndex, kind: "zoom", sound: ev.sound ?? null };
      }
      const t = i / FPS;
      await emit(
        playState(ply, { zoom: zoomFor(t), race: raceHud(ply, t) }),
        1 / FPS,
        { kind: "swing-zoom", ply: plyIndex, hand: true },
      );
    }
    spanOf(ev, start);
    // The camera it leaves: whole again after a pull-out, and the push's
    // last camera when it holds no frame (review 104 N1).
    if (pullOut) return null;
    return frames > 0 ? zoomFor((frames - 1) / FPS) : { ...z };
  };

  /**
   * As a move lands, the race numbers that it changed pop, over the first
   * RACE_TICK_SECONDS of the move's own time, at most `budget` seconds.
   * Above the board, so these frames show the position itself; they are
   * their own kind all the same, because a frame of a moving counter is not
   * a plain position. Returns the seconds it used.
   */
  const playRaceTick = async (ply, plyIndex, budget) => {
    const hud = raceHud(ply);
    // A counter that waits for its flash takes the tick's time too, so the
    // ply's next beat starts as long after the landing as always.
    if (!hud || !(hud.a.changed || hud.b.changed || ply === racePending)) {
      return 0;
    }
    const frames = Math.max(
      0,
      Math.min(Math.round(RACE_TICK_SECONDS * FPS), Math.round(budget * FPS)),
    );
    for (let i = 0; i < frames; i += 1) {
      await emit(playState(ply, { race: raceHud(ply, i / FPS) }), 1 / FPS, {
        kind: "race-tick",
        ply: plyIndex,
      });
    }
    return frames / FPS;
  };

  /**
   * The EDL events of one ply, in list order, as the move lands; then the
   * plain position rests. Each effect runs frame by frame and is its own
   * kind, because the encode check classifies "move" frames by the board
   * under them. Like the shake, every effect must give the board back exactly
   * as it found it, so the box is read again afterwards and must match.
   */
  /**
   * `intoEnding`: the ending cuts in after these events, so a zoom that is
   * the last of them holds to its last frame and no rest follows it.
   * Returns the camera that zoom leaves (as playLeadZoom does), for the
   * ending to hold; null when the board is whole again.
   */
  const playEvents = async (ply, plyIndex, { intoEnding = false } = {}) => {
    const landing = landingEventsAt(plyIndex);
    const endsInZoom = intoEnding && landing.at(-1)?.kind === "zoom";
    let leftZoom = null;
    // The ply's overlays open after its trap's word, its plants, or (a
    // death card) its last event (overlaysOpenAfter): also after a zoom or
    // a sound, else a death card after the capture's zoom never opened.
    const opensAfter = overlaysOpenAfter(plyIndex);
    const openOverlaysAfter = async (ev) => {
      if (ev === opensAfter) await openPlyOverlays(ply, plyIndex);
    };
    for (const ev of landing) {
      const label = { ply: plyIndex, kind: ev.kind, sound: ev.sound ?? null };
      if (ev.kind === "zoom") {
        // The walls land before the camera moves, and the zoom's sound
        // waits with it (camera-beats.mjs, C101).
        const wait = zoomWaitAfterLanding({
          landedAt: moveTimes.findLast((m) => m.ply === plyIndex).at,
          now: elapsed,
        });
        if (Math.round(wait * FPS) > 0) {
          await emit(playState(ply), Math.round(wait * FPS) / FPS, {
            kind: "move",
            ply: plyIndex,
          });
        }
      }
      const start = elapsed;
      if (ev.kind === "blunder" || ev.kind === "brilliant") {
        markAt.set(plyIndex, start);
      }
      if (ev.kind === "race") {
        raceTicksInFlash = racePending === ply;
        racePending = null;
      }
      if (ev.kind === "race" && RACE_DISTANCES) {
        const before = RACE_DISTANCES[plyIndex];
        const after = RACE_DISTANCES[plyIndex + 1];
        const change = Math.max(
          Math.abs(after[1] - before[1]),
          Math.abs(after[2] - before[2]),
        );
        if (change < RACE_MIN_CHANGE) {
          fault(
            "race-small",
            plyIndex,
            `the race flash on ply ${plyIndex} shows a change of ${change} step${change === 1 ? "" : "s"} (${[1, 2].map((id) => `${seatColors[id]} ${before[id]} to ${after[id]}`).join(", ")}); flash it only for ${RACE_MIN_CHANGE} or more`,
          );
        }
      }
      lintVoice(ev, plyIndex);
      const said = stampLints.get(ev);
      if (said?.covers) fault("stamp-covers", plyIndex, said.covers);
      if (said?.flat) fault("stamp-flat", plyIndex, said.flat);
      if (fxCovers.has(ev))
        fault("mark-covers-wall", plyIndex, fxCovers.get(ev));
      if (fxHides.has(ev)) fault("mark-covers-pawn", plyIndex, fxHides.get(ev));
      if (fxCuts.has(ev)) fault("mark-cut", plyIndex, fxCuts.get(ev));
      if (ev.sound) {
        const sound = meme(ev.sound);
        // A stamp's or trap's sound lands with its word (-12 vet, 2026-10-31:
        // the trap's sting-1 started 0.4 s before TRAPPED appeared). A
        // "sound" event has no picture: it lands with its move, not after
        // the race tick that plays first (Nil, 2026-11-01, C41: whoosh-1
        // came 0.30 s after the move on -15 v4 ply 34 and -01-2 54 and 60).
        cueEvent(
          {
            ...sound,
            gain: sound.gain * (ev.kind === "scared" ? STING_STEP : 1),
          },
          ev,
          ev.kind === "sound"
            ? moveTimes.findLast((m) => m.ply === plyIndex).at
            : elapsed +
                (ev.kind === "stamp"
                  ? STAMP_LAND_AT
                  : ev.kind === "trap"
                    ? TRAP_STAMP_AT
                    : ev.kind === "knock"
                      ? KNOCK_RUN_UP
                      : 0),
        );
      }
      if (ev.kind === "sound") {
        stillNext = label;
        // Its span starts where its sound does: on the move's landing.
        spanOf(ev, moveTimes.findLast((m) => m.ply === plyIndex).at);
        await openOverlaysAfter(ev);
        continue;
      }
      if (ev.kind === "zoom") {
        const z = frameZoom(ev.frame, ev.scale, {
          boards: [ply],
          drift: ZOOM_DRIFT,
          label: `zoom on ply ${plyIndex}`,
          report: (kind, m) => fault(kind, plyIndex, m),
        });
        const out = endsInZoom && ev === landing.at(-1) ? 0 : ZOOM_OUT;
        const frames = Math.round((ZOOM_IN + ev.holdSeconds + out) * FPS);
        const mid = Math.round((ZOOM_IN + ev.holdSeconds / 2) * FPS);
        const zoomFor = (t) => ({
          ...z,
          scale: zoomAt(t, z.scale, ev.holdSeconds),
        });
        for (let i = 0; i < frames; i += 1) {
          if (i === mid) stillNext = label;
          await emit(playState(ply, { zoom: zoomFor(i / FPS) }), 1 / FPS, {
            kind: "swing-zoom",
            ply: plyIndex,
          });
        }
        // A zoom with no pull-out leaves the camera on its last frame.
        if (out === 0) leftZoom = zoomFor((frames - 1) / FPS);
        spanOf(ev, start);
        await openOverlaysAfter(ev);
        continue;
      }
      const seconds = {
        ...MARK_SECONDS,
        stamp: STAMP_LAND_AT + stampSeconds(ev.text),
        trap: Math.max(TRAP_SECONDS, TRAP_STAMP_AT + stampSeconds(ev.text)),
        plant: plantSeconds(ev),
        knock: KNOCK_SECONDS,
        race: RACE_FLASH_SECONDS,
        path: ev.kind === "path" ? pathSeconds(ev) : 0,
      }[ev.kind];
      const frames = Math.round(seconds * FPS);
      if (ev.kind === "path") {
        const { walks } = PATHS.get(ev);
        walks.forEach((w, k) =>
          cueWalkTicks(
            w.points,
            start + (k === walks.length - 1 ? lastWalkFrom(ev) : 0),
          ),
        );
      }
      // A stamp's or trap's still shows its word; a race flash's shows the
      // counter at its second swell (stage.html swells it as sin^2 over
      // RACE_FLASH_SECONDS, so the middle frame falls between the two swells,
      // with no glow; the second comes after the RACE_TICK_SECONDS tick); the
      // others are judged mid-effect.
      const stillAt =
        ev.kind === "trap"
          ? Math.round((TRAP_STAMP_AT + 0.4) * FPS)
          : ev.kind === "stamp"
            ? Math.round((STAMP_LAND_AT + 0.4) * FPS)
            : ev.kind === "race"
              ? Math.round(RACE_FLASH_SECONDS * 0.75 * FPS)
              : ev.kind === "knock"
                ? Math.round((KNOCK_RUN_UP + SOUND_HITS[ev.sound].at(-1)) * FPS)
                : Math.round(frames / 2);
      // A cover clip that opens with the word of the ply's last trap.
      const withWord =
        ev === landing.findLast((e) => e.kind === "trap")
          ? timedOverlays(plyIndex, "word")
          : [];
      for (let i = 0; i < frames; i += 1) {
        if (i === stillAt) stillNext = label;
        if (i === Math.ceil(TRAP_STAMP_AT * FPS)) withWord.forEach(openOverlay);
        const extra = momentState(ev, ply, i / FPS, seconds, i);
        await emit(playState(ply, extra), 1 / FPS, {
          kind: `beat-${ev.kind}`,
          ply: plyIndex,
        });
        /*
          The blunder shakes like the winning move, so it is held to the same
          guard: translation and rotation only, read on every shaking frame.
        */
        if (extra.shake > 0) {
          const sc = await shakeScaleFactors();
          if (
            Math.abs(sc.x - 1) > SCALE_TOLERANCE ||
            Math.abs(sc.y - 1) > SCALE_TOLERANCE
          ) {
            throw new Error(
              `the blunder shake on ply ${plyIndex} SCALED the composition (x ${sc.x.toFixed(4)}, y ${sc.y.toFixed(4)}). Translation and rotation only.`,
            );
          }
        }
      }
      spanOf(ev, start);
      await openOverlaysAfter(ev);
    }
    if (!endsInZoom) {
      // The rest of the ply's pace, from its landing (timeline-frames.mjs).
      const landedAt = moveTimes.findLast((m) => m.ply === plyIndex).at;
      await emit(
        playState(ply),
        restAfterEvents({
          landedAt,
          pace: paceAt(plyIndex),
          now: elapsed,
          // The next turn lands over the end of this rest.
          minRest: Math.max(
            EFFECT_REST_SECONDS,
            leadLeastSeconds(plyIndex + 1),
          ),
        }),
        { kind: "move", ply: plyIndex },
      );
    }
    // A zoom that runs into the ending (endsInZoom) keeps the camera on
    // purpose, and the ending holds it (holdForOverlay); every other ply
    // gives the board back exactly. boardRectNow reads the camera layer.
    if (leftZoom) return leftZoom;
    const after = await boardRectNow();
    if (JSON.stringify(after) !== JSON.stringify(encodedBoardRect)) {
      throw new Error(
        `the effects on ply ${plyIndex} did not give the board back - before ${JSON.stringify(encodedBoardRect)} after ${JSON.stringify(after)}`,
      );
    }
    return null;
  };

  /*
    The opening (Nil, 2026-11-05, C56: the VS banners and the curtain had
    become repetitive). The opening walks (edl.mjs introPaths) start at
    once, bro's first, each with the narrator's words for its side when the
    "vs" line names both (intro-voice.mjs), else as introWalkPlan times them,
    each ticking its steps as it draws, and
    as each starts, its side's name pops up over its cat (openingNames).
    The VS sound lands with the first name, so the video has sound from its
    first frame. The last walk's hold gets a soft settle sound SETTLE_AT
    into it, so the opening has no gap of silence over about 0.4 s (Wall
    Game Director, 2026-10-29). A contact-sheet still of each walk once it
    is drawn.

    The first move comes as the last walk has faded, and the names fade
    with it: a hold after the walks was a gap of silence (0.66 s at a 0.5 s
    beat, Csp, local preview, 2026-11-05). The walks are the start
    position's beat. The rules line shows from the opening's start until it
    has had its reading time (overlays.mjs readingSeconds; it was on screen
    3.4 s for the 4.5 s its 11 words need, Wall Game Director, 2026-10-29),
    over the first moves if the walks are shorter: a silent hold for it
    would break the opening's silence rule (OPENING_SILENCE_SECONDS). It
    gives the head row to the race counter sooner at a ply with an event,
    which may need the counter.
  */
  const goalUntil = goalOn ? elapsed + readingSeconds({}, GOAL_LINE) : 0;
  const introPlan = planIntro();
  const introSeconds = introWalkSeconds(introPlan);
  const introStart = elapsed;
  const names = wallz
    ? openingNames(introPlan, dailyName, (id) => side(id).hex, buttonsOnBoard)
    : [];
  for (const { paint } of names) {
    log(
      `opening name "${paint.text}" at ${cellUnder(paint.x, paint.y - paint.size / 2)}${paint.plate ? ", on a dark plate: every side meets a walk's dots" : ""}`,
    );
  }
  // A name covers no pawn (Wall Game Director, 2026-11-05, from VR1's
  // review 150 N2): its letters' box against each pawn the page drew.
  for (const { paint, coversNumber } of names) {
    if (coversNumber) {
      fault(
        "name-covers-number",
        START_PLY - 1,
        `the opening name "${paint.text}" covers a walk's number: no side of its cat is free`,
      );
    }
    const under = pawnUnderName(paint, pawnSpots.get(START_PLY) ?? [], {
      letterWidth: NAME_LETTER_WIDTH,
      pitchX: GRID.pitchX,
      pitchY: GRID.pitchY,
    });
    if (under) {
      fault(
        "name-covers-pawn",
        START_PLY - 1,
        `the opening name "${paint.text}" covers the pawn on ${cellUnder(under.x, under.y)}`,
      );
    }
  }
  /** The names `t` seconds into the opening, at `alpha`. */
  const namesAt = (t, alpha = 1) =>
    names
      .filter((n) => t >= n.from)
      .map((n) => ({
        ...n.paint,
        pop: Math.min(1, (t - n.from) / NAME_POP_SECONDS),
        alpha,
      }));
  if (wallz && PLAYS_OPENING) {
    vsHitAt = introStart;
    const vsSound = sounds[style.vsSound];
    // None in a narrated video (C106): the first line starts here alone.
    if (vsSound) {
      cue({ ...vsSound, gain: vsSound.gain * STING_STEP }, "vs", {
        at: vsHitAt,
      });
    }
  }
  for (const w of introPlan) {
    cueWalkTicks(w.points, introStart + w.start, { draw: w.draw });
    log(`intro path: ${logName(w.player)}, ${w.points.length - 1} steps`);
  }
  if (introPlan.length > 0) {
    const last = introPlan.at(-1);
    cue(
      {
        name: "settle",
        // The wall click, low and soft: the walks have done their counting.
        file: join(AUDIO_DIR, "wall.wav"),
        rate: 0.75,
        // Under the ticks: it ends the counting, it does not hit.
        gain: SITE_VOLUMES.wall * MOVE_GAIN * SETTLE_STEP,
      },
      "tick",
      { at: introStart + last.start + last.draw + SETTLE_AT },
    );
  }
  const span01 = (x) => Math.max(0, Math.min(1, x));
  const stillsAt = introPlan.map((w) =>
    Math.round((w.start + w.draw + 0.2) * FPS),
  );
  const introFrames = Math.round(introSeconds * FPS);
  const introBoard = fileUrl(
    TURN_BOARDS?.calm[START_PLY] ?? boardFrames[START_PLY],
  );
  for (let i = 0; i < introFrames; i += 1) {
    const t = i / FPS;
    if (stillsAt.includes(i)) {
      stillNext = { ply: START_PLY, kind: "intro-path", sound: null };
    }
    await emit(
      playState(START_PLY, {
        board: introBoard,
        path: {
          cell: GRID.pitchX,
          lines: introPlan
            .filter((w) => t >= w.start)
            .map((w) => ({
              hex: side(w.player).hex,
              cells: w.cells,
              points: w.points,
              steps: w.points.length - 1,
              drawn: span01((t - w.start) / w.draw),
              alpha: 1 - span01((t - w.fadeAt) / WALK_FADE_SECONDS),
            })),
        },
        names: namesAt(
          t,
          1 -
            span01((t - introSeconds + NAME_FADE_SECONDS) / NAME_FADE_SECONDS),
        ),
      }),
      1 / FPS,
      { kind: "intro-path", ply: START_PLY - 1 },
    );
  }
  // The first move lands piece by piece, once the last walk is gone.
  if (introFrames > 0 && leadSeconds(START_PLY) > 0) {
    await emit(playState(START_PLY), leadSeconds(START_PLY), {
      kind: "initial",
      ply: START_PLY - 1,
    });
  }
  // With no opening, the starting position gets a beat of its own. With a
  // startPly, it is the position before that ply; it is labelled as that
  // earlier ply, which the video never plays on its own.
  if (introFrames === 0) {
    await emit(playState(START_PLY), paceAt(START_PLY), {
      kind: "initial",
      ply: START_PLY - 1,
    });
  }

  const winnerId = outcome?.winnerId ?? null;
  let musicEndAt = null;
  /** The second each ply's beat starts: a freeze, explain or lead zoom included. */
  const beatStartAt = new Map();

  for (let ply = START_PLY + 1; ply <= LAST_BOARD; ply += 1) {
    const plyIndex = ply - 1;
    const isLast = ply === history.length;
    if (elapsed >= goalUntil - 1e-6 || eventsAt(plyIndex).length > 0) {
      goalOn = false;
    }
    beatStartAt.set(plyIndex, elapsed);
    if (wallz) await playFreeze(ply, plyIndex);
    const leadPath = wallz ? leadPathAt(plyIndex) : undefined;
    if (leadPath) await playLeadPath(ply, plyIndex, leadPath);
    const lead = wallz ? leadZoomAt(plyIndex) : undefined;
    const explain = wallz
      ? eventsAt(plyIndex).find((e) => e.kind === "explain")
      : undefined;
    const flashback = wallz
      ? eventsAt(plyIndex).find((e) => e.kind === "flashback")
      : undefined;
    /*
      The capture's zoom runs straight into the ending's impact: no pull-out
      and no still board before it (Wall Game Director, 2026-10-29: a still,
      silent board held 0.6-0.8 s after the climax). Only into an ending
      whose impact is its first frame (gg, ko): its white flash covers the
      camera's cut back to the whole board.
    */
    const intoEnding =
      wallz &&
      isLast &&
      winnerId !== null &&
      endingTimings[style.ending].impact === 0;
    const leadIntoEnding =
      intoEnding &&
      lead !== undefined &&
      landingEventsAt(plyIndex).length === 0;
    // The camera a lead zoom into the ending leaves (playLeadZoom).
    let leftZoom = null;
    if (
      wallz &&
      RACE_DISTANCES &&
      [1, 2].some(
        (id) => RACE_DISTANCES[ply][id] !== RACE_DISTANCES[plyIndex][id],
      ) &&
      raceWaitsForFlash({
        events: eventsAt(plyIndex),
        overlayReadsCounter: [
          liveOverlay()?.asset.draw,
          ...plyOverlays(plyIndex).map((e) => OVERLAYS[e.asset].draw),
        ].includes("compare"),
      })
    ) {
      racePending = ply;
    }
    if (lead) {
      leftZoom = await playLeadZoom(ply, plyIndex, lead, {
        pullOut: !leadIntoEnding,
      });
    } else if (flashback) {
      await playFlashback(ply, plyIndex, flashback);
    } else if (explain?.callback) {
      await playCallback(ply, plyIndex, explain);
    } else if (explain) {
      await playExplain(ply, plyIndex, explain);
    } else {
      if (leadPath && leadSeconds(plyIndex) > 0) {
        await emit(
          playState(ply - 1, { fastForward: null }),
          leadSeconds(plyIndex),
          { kind: "hand", ply: plyIndex, hand: true },
        );
      }
      land(plyIndex);
    }
    /*
      The hand is gone before the ply's own first effect or picture: they
      wait HAND_OUT, which the counter's tick fills when it has one. A
      fast-forward plays no effects, and its one picture lies over the hand.
    */
    const handLeaves =
      handSeconds(plyIndex) > 0 &&
      !lead &&
      !explain &&
      !flashback &&
      !fastRangeOf(plyIndex) &&
      (landingEventsAt(plyIndex).length > 0 ||
        plyOverlays(plyIndex).length > 0) &&
      paceAt(plyIndex) > HAND_OUT + 1 / FPS;
    if (wallz) {
      // A fast-forward's overlay closes as the move after its range lands.
      const live = liveOverlay();
      if (live && live.closesOnBoard !== null && ply >= live.closesOnBoard) {
        closeOverlay();
      }
    }
    let leftSeconds = 0;
    if (handLeaves) {
      leftSeconds = await playRaceTick(ply, plyIndex, RACE_TICK_SECONDS);
      if (leftSeconds === 0) {
        await emit(playState(ply), HAND_OUT, { kind: "move", ply: plyIndex });
        leftSeconds = HAND_OUT;
      }
    }
    if (wallz) {
      // Some open after a landing event instead (playEvents).
      if (!overlaysOpenAfter(plyIndex)) await openPlyOverlays(ply, plyIndex);
    }
    /*
      The tick takes its time from a plain move's hold, leaving that hold
      one frame at least; a move with effects keeps all of its own.
    */
    const plainMove =
      wallz && !isLast && landingEventsAt(plyIndex).length === 0;
    // A lead zoom, an explain and a flashback tick the counter in their own
    // frames.
    const ticked = handLeaves
      ? leftSeconds
      : wallz && !lead && !explain && !flashback
        ? await playRaceTick(
            ply,
            plyIndex,
            plainMove ? paceAt(plyIndex) - 1 / FPS : RACE_TICK_SECONDS,
          )
        : 0;

    if (wallz && isLast) {
      /*
        The last move lands and holds one beat (or plays its EDL events), and
        then the ending plays over the final screenshot. Ending frames are
        their own kind: the encode check classifies "move" frames by the board
        under them, and an ending frame is not a plain position of the game.
      */
      if (landingEventsAt(plyIndex).length > 0) {
        leftZoom = await playEvents(ply, plyIndex, { intoEnding });
      } else if (!leadIntoEnding) {
        await emit(playState(ply), paceAt(plyIndex), {
          kind: "move",
          ply: plyIndex,
        });
      }
      await holdForOverlay(ply, plyIndex, { ending: true, zoom: leftZoom });
      musicEndAt = elapsed;
      // The ending covers the board: an overlay still open closes here.
      closeOverlay();
      // The ending's caption bar (overlays.mjs "bar") opens at its impact,
      // or as a draw's hold starts, and closes before the loop tail.
      const bar = barAt(plyIndex);
      /*
        The bar's ring (edl.mjs `ring`): a plain ring in the seat's colour
        round the named pawn, t seconds after the bar opens, on every frame
        the bar shows (Wall Game Director, 2026-11-06).
      */
      const ringOf = BAR_RINGS.get(bar);
      const barRing = (t) =>
        ringOf
          ? {
              cellFx: {
                kind: "ring",
                t,
                cell: cellAt(ringOf.cell),
                size: GRID.pitchX,
                color: side(ringOf.player).hex,
              },
            }
          : {};
      /*
        The ending holds as long as its bar's line needs to be read (Wall
        Game Director, 2026-10-29: Nil's "you can run but you can't hide"
        is 7 words, 3.3 s, and the gg ending shows the bar 2.6 s).
        validateEdl caps a line at the 4 s maximum; a short line keeps the
        ending's own length. `shows` is how long the ending shows the bar
        as it is; the hold grows by what is missing, to a whole frame.
      */
      const barRead = bar
        ? readingSeconds(
            OVERLAYS[bar.asset],
            bar.text ?? OVERLAYS[bar.asset].line,
          )
        : 0;
      // Fully shown for its reading time: its pop (or the ending's white
      // flash, if longer) and its fade at the video's end come on top.
      const holdFor = (shows, flash) => {
        const needs =
          barRead +
          Math.max(TEXT_TIMING.overlayPop, flash) +
          TEXT_TIMING.overlayFade;
        const more = Math.ceil(Math.max(0, needs - shows) * FPS) / FPS;
        if (more > 0) log(`ending held +${more.toFixed(1)} s for the bar`);
        return more;
      };
      if (winnerId) {
        const timing = endingTimings[style.ending];
        const impactFrame = Math.round(timing.impact * FPS);
        const how = `wins ${FINISH_WORD === "HOME" ? "by reaching home" : (REASON_WORDS[outcome.reason] ?? outcome.reason)}`;
        // Where the GG card rests off the bar's ringed pawn, or null
        // (stage.html __ggCardFit; set below).
        let cardFit = null;
        /** The cell the game ended on, or the board's middle. */
        const endAt = cellAt(
          cellOfPly(plyIndex) ?? [GRID.rows / 2 - 0.5, GRID.cols / 2 - 0.5],
        );
        const replayed =
          style.ending === "replay" ? await replayLook(plyIndex, endAt) : null;
        // The ko banner's slanted band starts here, in shares of the board.
        const bannerUp = unionOf(endBoxes(endAt)).y1 > KO_BANNER_TOP;
        const ending = (t) => ({
          kind: style.ending,
          t,
          ...(cardFit ? { cardFit } : {}),
          at: endAt,
          cell: GRID.pitchX,
          before: fileUrl(boardFrames[ply - 1]),
          stamp: FINISH_WORD,
          ...(replayed && {
            zoom: replayCamera(t, replayed.origin),
            badge: replayed.badge,
            stampSpot: replayed.stampSpot,
          }),
          ...(style.ending === "ko" && {
            bannerUp,
            // The pawn it throws off: the caught one, or the loser's.
            thrown:
              capturePicture?.mouseSrc ?? side(winnerId === 1 ? 2 : 1).portrait,
          }),
          how,
          crack: ENDS_BY_MOVE.includes(outcome.reason),
          winner: { ...side(winnerId), name: dailyName(winnerId) },
          loser: {
            ...side(winnerId === 1 ? 2 : 1),
            name: dailyName(winnerId === 1 ? 2 : 1),
          },
        });
        // The finish slot's first note lands at the impact, or as a death
        // card on this ply opens (overlays.mjs DEATH_CARDS): the file starts
        // its silent lead-in early (meme-sounds.mjs LEAD_INS).
        const deathCard = overlayWindows.find(
          (w) => w.ev.ply === plyIndex && DEATH_CARDS.includes(w.asset.card),
        );
        const finishWithBar = EDL?.finishAt === "bar";
        const finishLead = leadInOf(sounds.finish.name);
        const finishNote =
          deathCard && !finishWithBar
            ? deathCard.start
            : elapsed + timing.impact;
        cue(sounds.finish, "finish", { at: finishNote, leadIn: finishLead });
        if (deathCard && !finishWithBar) {
          log(
            `finish sound ${sounds.finish.name} at ${deathCard.start.toFixed(2)} s, as the ${deathCard.ev.asset} card opens`,
          );
        }
        if (finishLead > 0) {
          log(
            `finish sound ${sounds.finish.name} starts ${finishLead.toFixed(2)} s early: its silent lead-in, so its first note is at ${finishNote.toFixed(2)} s`,
          );
        }
        /*
          A GG card that would cover a part of the bar's ring moves off it: it
          slides away from the ring and shrinks as far as it must
          (stage.html __ggCardFit; task 87da8cb3, Wall Game Director,
          2026-11-13: on wYcrCoxU the ring on g5 read only 1.35 s), so the
          ring and the bar show for the whole ending. Where no place clears
          the ring, the card comes in later: the ending's clock stops on its
          last frame before the card for `cardWait` frames, so the ring and
          the bar read alone for GG_RING_ALONE_SECONDS from the impact (X5F,
          2026-11-09: the card hid the ringed cat on b3 for 4.4 s of the
          bar's 4.85 s). A pawn beside the card keeps the ending as it was.
          The ring keeps its own clock.
        */
        /*
          The gg crack starts on the last move's cell and the whole board
          greys: a ring on the pawn of that cell frames a grey, cracked
          cell, not the pawn (lab-2026-12-07-23, vet 2026-12-07: the ring on
          the catcher on g7 for the whole GG card). The ring goes on
          another pawn, or the bar takes none.
        */
        const crackAt = ENDS_BY_MOVE.includes(outcome.reason)
          ? cellOfPly(plyIndex)
          : null;
        if (
          style.ending === "gg" &&
          ringOf &&
          crackAt &&
          crackAt[0] === ringOf.cell[0] &&
          crackAt[1] === ringOf.cell[1]
        ) {
          fault(
            "ring-on-crack",
            plyIndex,
            `the bar's ring is on the ${bar.ring}, on the cell where the gg crack starts: the ring frames a grey, cracked cell, not the pawn; ring another pawn or give the bar no ring`,
          );
        }
        const ringBox = () => {
          const at = cellAt(ringOf.cell);
          const rx = GG_RING_REACH * GRID.pitchX;
          const ry = GG_RING_REACH * GRID.pitchY;
          return { x0: at.x - rx, y0: at.y - ry, x1: at.x + rx, y1: at.y + ry };
        };
        const covers =
          style.ending === "gg" &&
          ringOf &&
          (await stage.evaluate(
            ([e, box]) => window.__ggCardCovers(e, box),
            [ending(timing.cardIn), ringBox()],
          ));
        if (covers) {
          cardFit = await stage.evaluate(
            ([e, box]) => window.__ggCardFit(e, box),
            [ending(timing.cardIn), ringBox()],
          );
          if (cardFit) {
            fault(
              "gg-card-moved",
              plyIndex,
              `the GG card moves off the ringed ${bar.ring}: ${cardFit.scale < 1 ? `${Math.round(cardFit.scale * 100)}% of its size, ` : ""}${Math.abs(cardFit.dy) >= Math.abs(cardFit.dx) ? (cardFit.dy < 0 ? "up" : "down") : cardFit.dx < 0 ? "left" : "right"} ${(Math.hypot(cardFit.dx, cardFit.dy) / GRID.pitchX).toFixed(1)} cells`,
            );
          } else {
            fault(
              "gg-card-waits",
              plyIndex,
              `the GG card covers the ringed ${bar.ring} at every place down to its smallest size: it comes in ${GG_RING_ALONE_SECONDS} s after the impact`,
            );
          }
        }
        const cardWait =
          covers && !cardFit
            ? Math.max(
                0,
                Math.round(
                  (GG_RING_ALONE_SECONDS - (timing.cardFrom - timing.impact)) *
                    FPS,
                ),
              )
            : 0;
        const cardFrame = Math.floor(timing.cardFrom * FPS);
        if (cardWait > 0) {
          log(
            `GG card in ${(cardWait / FPS).toFixed(2)} s later: it covers the ringed pawn`,
          );
        }
        const endingClock = (i) =>
          (i < cardFrame
            ? i
            : i < cardFrame + cardWait
              ? cardFrame - 1
              : i - cardWait) / FPS;
        const endingFrames = Math.round(timing.seconds * FPS) + cardWait;
        /*
          A replay starts with the rewind's sound, and its move lands with its
          own click: from the catch to the impact there were 2.3 s of silence
          (Wall Game Director, 2026-12-26: 1.5 s at most).
        */
        if (replayed) {
          cue(meme(REWIND_SOUND), "replay", { at: elapsed });
          cue(moveClick(plyIndex), "replay", { at: elapsed + timing.impact });
        }
        for (let i = 0; i < endingFrames; i += 1) {
          if (bar && i === impactFrame) openOverlay(bar);
          await emit(
            playState(ply, {
              // A replay counts with its board: the numbers from before the
              // move until it lands again (Wall Game Director, 2026-12-26:
              // "a newcomer must not read 0 beside a cat that has not moved").
              ...(replayed && {
                race:
                  i < impactFrame
                    ? raceHud(ply - 1)
                    : raceHud(ply, (i - impactFrame) / FPS),
              }),
              ending: ending(endingClock(i)),
              credit: creditAt(endingClock(i)),
              ...(i >= impactFrame && barRing((i - impactFrame) / FPS)),
            }),
            1 / FPS,
            { kind: "ending", ply: plyIndex },
          );
          // What the ending draws on every frame the bar shows: the bar
          // goes where none of it is. Not only at the impact and at rest:
          // the ko banner sweeps in and the replay's badge and stamp pop,
          // and between two moments they cross other bands (Video Reviewer
          // 1, review 30; Wall Game Director, 2026-10-28).
          if (bar && i >= impactFrame) {
            liveOverlay().avoid.push(...(await endingBoxes()));
          }
        }
        const barShows = (endingFrames - impactFrame) / FPS + timing.hold;
        /*
          The GG card holds for its words' reading time ("GG", the winner,
          how), fully shown from cardIn (Wall Game Director, 2026-10-30: on
          v-2026-10-30-8 it was fully shown 1.85 s, and "GG Bot wins by
          resignation" needs 2.7 s; on a resignation it is the hook's
          payoff). The card's last line, the call to action, is read too
          (VR1, review 115 N1; Nil: it must be read). With a bar, both
          are on screen together, and the ending holds for the longer of
          the two.
        */
        const cardMore =
          style.ending === "gg"
            ? Math.ceil(
                Math.max(
                  0,
                  readingSeconds(
                    {},
                    `GG ${dailyName(winnerId)} ${how}${PUZZLE ? "" : ` ${EDL?.cta ?? DEFAULT_CTA}`}`,
                  ) -
                    (timing.seconds - timing.cardIn + timing.hold),
                ) * FPS,
              ) / FPS
            : 0;
        if (cardMore > 0) {
          log(`ending held +${cardMore.toFixed(1)} s for the GG card`);
        }
        /*
          A puzzle's rewind starts once the finish sound has ended, so the
          two do not play together (Wall Game Director, 2026-11-22): the
          ending holds until then.
        */
        const finishEnd = PUZZLE
          ? finishNote - finishLead + audibleEndSeconds(sounds.finish)
          : 0;
        const finishWait =
          Math.ceil(Math.max(0, finishEnd - elapsed) * FPS) / FPS;
        const holdSeconds = Math.max(
          timing.hold +
            Math.max(bar ? holdFor(barShows, timing.flash) : 0, cardMore),
          finishWait,
        );
        if (PUZZLE && finishWait > 0) {
          log(
            `ending held to ${finishEnd.toFixed(2)} s, the end of the finish sound ${sounds.finish.name}, before the puzzle's rewind`,
          );
        }
        if (style.ending === "gg") {
          /*
            The GG card's call to action keeps moving while the ending
            holds (Nil, 2026-11-01: "start giving the CTA some animation
            to make it stand out more at the end of the short"): one frame
            at a time, its clock (`cta`) running on from the ending's.
          */
          const holdFrames = Math.round(holdSeconds * FPS);
          for (let i = 0; i < holdFrames; i += 1) {
            await emit(
              playState(ply, {
                ending: {
                  ...ending(timing.seconds),
                  cta: timing.seconds + i / FPS,
                },
                credit: creditAt(timing.seconds),
                ...barRing(
                  timing.seconds - timing.impact + (cardWait + i) / FPS,
                ),
              }),
              1 / FPS,
              { kind: "ending-hold", ply: plyIndex },
            );
          }
        } else {
          await emit(
            playState(ply, {
              ending: ending(timing.seconds),
              credit: creditAt(timing.seconds),
              ...barRing(timing.seconds - timing.impact + cardWait / FPS),
            }),
            holdSeconds,
            { kind: "ending-hold", ply: plyIndex },
          );
        }
      } else if (creditText) {
        /*
          A draw has no ending, so its hold carries the credit: faded in
          frame by frame, then held. Not "move" frames: a plain position
          has no credit over it.
        */
        if (bar) openOverlay(bar);
        const fade = Math.round(CREDIT_FADE_SECONDS * FPS);
        for (let i = 0; i < fade; i += 1) {
          await emit(
            playState(ply, { credit: creditAt(i / FPS), ...barRing(i / FPS) }),
            1 / FPS,
            {
              kind: "ending-hold",
              ply: plyIndex,
            },
          );
        }
        await emit(
          playState(ply, {
            credit: creditAt(CREDIT_FADE_SECONDS),
            ...barRing(CREDIT_FADE_SECONDS),
          }),
          DRAW_HOLD_SECONDS -
            fade / FPS +
            (bar ? holdFor(DRAW_HOLD_SECONDS, 0) : 0),
          { kind: "ending-hold", ply: plyIndex },
        );
      } else {
        if (bar) openOverlay(bar);
        await emit(
          playState(ply),
          DRAW_HOLD_SECONDS + (bar ? holdFor(DRAW_HOLD_SECONDS, 0) : 0),
          { kind: "move", ply: plyIndex },
        );
      }
      closeOverlay();
      if (PUZZLE && winnerId) await playPuzzle(ply, plyIndex);
      /*
        The loop tail (audit item 6): a white flash that fades into the
        video's own first frame, so the feed's loop cuts from a frame to
        the same frame.
      */
      const tail = Math.round(LOOP_SECONDS * FPS);
      for (let i = 0; i < tail; i += 1) {
        await emit({ ...firstState, rewind: 1 - i / (tail - 1) }, 1 / FPS, {
          kind: "loop",
          ply: plyIndex,
        });
      }
    } else if (wallz && landingEventsAt(plyIndex).length > 0) {
      await playEvents(ply, plyIndex);
    } else if (isLast && CAPTURE_SHAKE) {
      /*
        The winning move lands, then the frame shakes and settles.

        GEOMETRY IS CHECKED, NOT EYEBALLED. An earlier shake scaled the
        composition up during the effect and reset it afterwards, so the board
        came to rest 4.5% smaller than it started - a jump that "looks the same
        to me" did not catch. The two probes below render the SAME ply with no
        shake, once before the effect and once after it, and the bytes must be
        identical. Nothing but exact equality proves the transform came back.
      */
      const before = await probeGeometry(playState(ply), "shake-before");
      // This is a separate layer ON TOP of the move click: the click says a
      // piece moved, this says it hit something.
      cue(sounds.shake, "shake");
      const shakeFrames = Math.round(SHAKE_SECONDS * FPS);
      let worstScale = { x: 1, y: 1 };
      for (let i = 0; i < shakeFrames; i += 1) {
        const decay = 1 - i / shakeFrames;
        await emit(
          playState(ply, { shake: decay * decay, shakePhase: i }),
          1 / FPS,
          { kind: "winning-shake", ply: plyIndex },
        );
        /*
          Sampled on every shake frame, because the defect only exists while the
          effect is applied - and the two axes are tracked INDEPENDENTLY. An
          earlier version replaced the whole record only when X worsened, so a
          sample of {x: 1, y: 1.045} was thrown away before the Y test could ever
          see it: the check promised "any scale" and delivered "any scale that
          also moves X".
        */
        const sc = await shakeScaleFactors();
        if (Math.abs(sc.x - 1) > Math.abs(worstScale.x - 1))
          worstScale.x = sc.x;
        if (Math.abs(sc.y - 1) > Math.abs(worstScale.y - 1))
          worstScale.y = sc.y;
      }
      await emit(playState(ply), FINAL_HOLD_SECONDS, {
        kind: "move",
        ply: plyIndex,
      });
      const after = await probeGeometry(playState(ply), "shake-after");
      const same =
        before.rect.x === after.rect.x &&
        before.rect.y === after.rect.y &&
        before.rect.w === after.rect.w &&
        before.rect.h === after.rect.h;
      const residue = pixelResidue("shake-before", "shake-after");
      /*
        Both halves must hold, and a failure STOPS THE RENDER. An earlier version
        recorded a sentence and carried on, so a broken shake would have been
        reported in a log line nobody reads and shipped anyway.
      */
      const scaled =
        Math.abs(worstScale.x - 1) > SCALE_TOLERANCE ||
        Math.abs(worstScale.y - 1) > SCALE_TOLERANCE;
      if (scaled) {
        throw new Error(
          `the shake SCALED the composition (worst x ${worstScale.x.toFixed(4)}, worst y ${worstScale.y.toFixed(4)}). ` +
            `A scale cannot return to where it began and leaves the board a different size after the effect. ` +
            `Translation and rotation only.`,
        );
      }
      if (!same) {
        throw new Error(
          `the shake moved the board and did not put it back - before ${JSON.stringify(before.rect)} after ${JSON.stringify(after.rect)}`,
        );
      }
      shakeGeometryVerdict =
        `no scale during shake (worst x ${worstScale.x.toFixed(4)}, y ${worstScale.y.toFixed(4)}), ` +
        `board box identical after (${after.rect.w}x${after.rect.h} at ${after.rect.x},${after.rect.y}), ` +
        `pixel residue ${residue.differing}/${residue.pixels} px, worst ${residue.maxDelta}/765`;
    } else {
      await emit(
        playState(ply),
        isLast
          ? paceAt(plyIndex) + FINAL_HOLD_SECONDS
          : paceAt(plyIndex) - ticked,
        {
          kind: "move",
          ply: plyIndex,
        },
      );
    }
    if (wallz && !isLast) await holdForOverlay(ply, plyIndex);
    if (ply % 10 === 0) log(`  ${ply}/${history.length} plies composed`);
  }
  // A preview can stop before an overlay closes.
  closeOverlay();
  await placeOverlays();

  // --- the end card, in the current look only: wallz has its own endings.
  if (!wallz && LAST_BOARD === history.length) {
    musicEndAt = elapsed;
    cue(
      existsSync(sounds.win.file)
        ? sounds.win
        : {
            name: "game_end",
            file: join(AUDIO_DIR, "game_end.mp3"),
            gain: SITE_VOLUMES.gameEnd,
          },
      "win",
    );
    await emit(
      {
        segment: "end",
        look: style.look,
        kicker: winnerId ? "WINNER" : "GAME OVER",
        winner: winnerId ? side(winnerId) : side(seats.bottom),
        how: outcome ? (REASON_WORDS[outcome.reason] ?? outcome.reason) : "",
      },
      END_SECONDS,
      { kind: "end-card" },
    );
  }
  await stage.close();

  /* -------------------------------------------------- the list's faults -- */

  // Each image's first second; the video's length; the ply a second shows.
  const starts = [];
  let videoSeconds = 0;
  for (const f of timeline) {
    starts.push(videoSeconds);
    videoSeconds += f.seconds;
  }
  const plyAt = (second) =>
    timeline[starts.findLastIndex((t) => t <= second + 1e-9)]?.ply ?? null;
  /*
    The narrator (narration.mjs, C103): each line on its beat, and the
    faults that stop it. A voice is a meme sound with a human voice
    (isNarrationClash: words, or a gasp, scream or cry) or an overlay
    clip's own sound (ducksOthers), from its first sound to its
    last over SOUND_FLOOR_DB.
  */
  const narrationVideo = {
    frames: timeline.map((f, i) => ({
      kind: f.kind,
      ply: f.ply,
      start: starts[i],
      seconds: f.seconds,
    })),
    landings: moveTimes,
    vsHitAt,
    videoSeconds,
  };
  const narrationLines = placeNarration(
    NARRATION,
    (line) => beatOf(line, narrationVideo),
    (key) =>
      NARRATION_DIR && existsSync(speechFile(key))
        ? soundSeconds(FFMPEG, speechFile(key))
        : null,
    EDL?.narrator,
  );
  if (!PLY_WINDOW) {
    NARRATION.forEach((line, i) => {
      if (narrationLines.some((l) => l.index === i)) return;
      fault(
        "narration-beat",
        typeof line.ply === "number" ? line.ply : null,
        `narration line ${i + 1} ("${line.text}") is on ${JSON.stringify(line.ply)}, which this video does not play`,
        0,
      );
    });
  }
  if (narrationLines.length > 0) {
    const voices = cues
      .filter((c) => c.ducksOthers || (c.meme && isNarrationClash(c.meme)))
      .map((c) => ({
        name: c.name,
        start: c.at + (c.meme ? leadInOf(c.meme) / c.rate : 0),
        end: cueEnd(
          c,
          c.at +
            audibleEndSeconds({ file: c.file, gain: c.gain, rate: c.rate }),
        ),
      }));
    for (const f of narrationFaults({
      placed: narrationLines,
      voices,
      endsAt: videoSeconds - END_FADE_SECONDS,
      preview: Boolean(PLY_WINDOW),
      // The VS card is before any ply; the puzzle's hold shows its ply.
      lintPly: (line) =>
        typeof line.ply === "number"
          ? line.ply
          : line.ply === "vs"
            ? null
            : plyAt(line.start),
    })) {
      fault(f.kind, f.ply, f.message, Number(f.at.toFixed(2)));
    }
    // Only the Phonon voices add a syllable at a full stop.
    for (const l of Object.hasOwn(PHONON_VOICES, EDL?.narrator ?? "")
      ? narrationLines
      : []) {
      if (l.missing) continue;
      const pause = shortPause(
        l.text,
        innerPauses(readFileSync(speechFile(l.key))),
      );
      if (pause === null) continue;
      fault(
        "narration-pause",
        typeof l.ply === "number" ? l.ply : null,
        `narration line ${l.index + 1} ("${l.text}") has a pause of ${pause.toFixed(2)} s at a full stop (a clear one has ${NARRATION_PAUSE_SECONDS} s): the voice may say an extra syllable there; hear that part alone, and if it does, write a comma for the full stop`,
        Number(l.start.toFixed(2)),
      );
    }
  }
  /*
    The pawn a line names (narration[i].pawn, C106: "when the narration talks
    about a given pawn ... it would be good if the video highlighted it"): a
    ring in its seat's colour on its cell, on each play image while the line
    plays (pointerShots splits the images at the line's ends). The ring
    follows the pawn from position to position, and glides with it (turn.mjs
    ringPoint). A WARN when a card or the
    ending covers the board, when the pawn is not on the board, when
    another pawn stands on its cell, or when the camera is zoomed in while
    the ring shows (one thing at a time: Wall Game Director, 2026-12-21,
    after C101 and C102).
  */
  /** @type {{ start: number, end: number, player: 1 | 2, piece: string, index: number }[]} */
  const pointerLines = [];
  for (const l of narrationLines) {
    const pawn = parsePawn(NARRATION[l.index].pawn);
    if (!pawn || l.missing) continue;
    pointerLines.push({
      start: l.start,
      end: l.end,
      player: SEAT_COLORS(replay)[1] === pawn.seat ? 1 : 2,
      piece: pawn.piece,
      index: l.index,
    });
  }
  /** The pointer on image `i` for line `p`, or null, with why not. */
  const pointerOn = (p, i) => {
    const st = shots[i].state;
    if (st.segment !== "play" || !boardIndexOf.has(st.board)) {
      return { pointer: null, why: "hidden" };
    }
    if (st.ending || DEATH_CARDS.includes(st.overlay?.card)) {
      return { pointer: null, why: "hidden" };
    }
    const pawns = REPLAYED.states[boardIndexOf.get(st.board)].pawns;
    const cell = pawnCell(pawns, p.player, p.piece);
    if (!cell) return { pointer: null, why: "gone" };
    const shared = boardPawns(pawns).some(
      (o) =>
        !(o.playerId === p.player && o.type === p.piece) &&
        o.cell[0] === cell[0] &&
        o.cell[1] === cell[1],
    );
    return {
      pointer: {
        cell: ringPoint(
          st.turn?.moving,
          { player: p.player, type: p.piece },
          cellAt(cell),
        ),
        size: GRID.pitchX,
        color: side(p.player).hex,
      },
      why: shared ? "shared" : null,
    };
  };
  for (const p of pointerLines) {
    const said = new Set();
    timeline.forEach((f, i) => {
      const end = starts[i] + f.seconds;
      if (end <= p.start + 1e-9 || starts[i] >= p.end - 1e-9) return;
      const on = pointerOn(p, i);
      const zoomed = on.pointer && (shots[i].state.zoom?.scale ?? 1) > 1;
      // A pawn can share its cell while the camera is zoomed in: both show.
      for (const why of [zoomed ? "zoomed" : null, on.why]) {
        if (!why || said.has(why)) continue;
        said.add(why);
        const name = NARRATION[p.index].pawn;
        const ply = timeline[i].ply ?? null;
        const at = Number(Math.max(starts[i], p.start).toFixed(2));
        const line = `narration line ${p.index + 1} names the ${name}`;
        if (why === "hidden") {
          fault(
            "pointer-hidden",
            ply,
            `${line}, but a card or the ending covers the board while it plays: no ring there`,
            at,
          );
        } else if (why === "gone") {
          fault(
            "pointer-gone",
            ply,
            `${line}, which is not on the board here: no ring`,
            at,
          );
        } else if (why === "zoomed") {
          fault(
            "pointer-zoom",
            ply,
            `${line}, and the camera is zoomed in while its ring shows: two things to look at at once; move the line or the zoom`,
            at,
          );
        } else {
          fault(
            "pointer-shared",
            ply,
            `${line}, and another pawn stands on its cell: the ring frames both`,
            at,
          );
        }
      }
    });
  }
  /*
    The hands (edl.mjs `wallHand`, hand.mjs), one for each move with a wall,
    from the landings and the frames there are: a frame may show one when it
    is a plain position (the counter may tick, a picture may lie over it),
    or when the scene that shot it says so (`hand` in its meta). In and
    right after a fast-forward the move before is too short, so the hand
    comes in over the one before it too, once this seat's last hand is gone.
  */
  /** @type {(ReturnType<typeof planHand> & { color: string, wall: string })[]} */
  const hands = [];
  const handFree = (i) =>
    timeline[i].hand ??
    ["move", "initial", "race-tick", "overlay"].includes(timeline[i].kind);
  /*
    Each turn lands piece by piece (turn.mjs, C111): the steps, then the
    walls, the last one on the move's landing. All of it is painted over the
    frames before that landing, as the hand is.
  */
  /** @type {{ ply: number, landed: number, start: number, pieces: ReturnType<typeof planTurn>["pieces"], walls: { line: number[], color: string }[] }[]} */
  const turns = [];
  if (TURN_LOOK && "recapture" in TURN_LOOK) {
    fault("turn-art", START_PLY, TURN_LOOK.recapture, 0);
  } else if (TURN_LOOK && "stop" in TURN_LOOK) {
    fault("turn-pawn", START_PLY, TURN_LOOK.stop, 0);
  }
  const cellPx = GRID.cellX * clip.width;
  if (TURN_BOARDS && Math.abs(cellPx - LABEL_CELL) > 1) {
    fault(
      "label-corner",
      START_PLY,
      `a cell is ${cellPx.toFixed(1)} px on the page, not ${LABEL_CELL}: the corner kept for its label (turn-boards.mjs LABEL_CORNER) was measured at ${LABEL_CELL} and can take a piece of a small pawn with it; look at the cells the pawns leave`,
      0,
    );
  }
  for (const { ply, at: landed } of TURN_BOARDS ? moveTimes : []) {
    const terms = wallsOf(ply);
    const steps = TURN_STEPS[ply];
    const last = moveTimes.findLast((m) => m.at < landed - 1e-6);
    const speeds = fastRangeOf(ply) ?? fastRangeOf(ply - 1);
    const count = steps.length + terms.length;
    // The end of the ply before, where it shows the plain position.
    let open = starts.findIndex((t) => t >= landed - 1e-6);
    while (
      open > 0 &&
      handFree(open - 1) &&
      boardIndexOf.get(shots[open - 1].state.board) === ply &&
      starts[open - 1] >= (last?.at ?? 0) - 1e-6
    ) {
      open -= 1;
    }
    const plan = planTurn({
      steps: steps.length,
      walls: terms.length,
      landed,
      // One frame of the position before stays.
      room: Math.max(0, landed - starts[open] - 1 / FPS),
      gap: zoomGaps.get(ply),
    });
    if (last && !speeds) {
      const gap = plan.pieces[0] ? plan.pieces[0].land - last.at : TURN_GAP;
      if (gap < TURN_GAP - 1e-6) {
        const pace =
          Math.ceil((paceAt(last.ply) + TURN_GAP - gap) * 20 - 1e-6) / 20;
        fault(
          "turn-short",
          last.ply,
          `ply ${ply} starts to land ${gap.toFixed(2)} s after ply ${last.ply}, and a new turn needs ${TURN_GAP.toFixed(2)} s to read as one (C111): give ply ${last.ply} ${pace.toFixed(2)} secondsPerMove${count > 1 ? ` (ply ${ply} has ${count} pieces, ${PIECE_GAP} s apart)` : ""}`,
          landed,
        );
      }
    }
    const color = seatColors[REPLAYED.movers[ply]];
    turns.push({
      ply,
      landed,
      ...plan,
      walls: terms.map((t) => ({
        line: wallLine(t),
        color: SITE_WALL_RGB[color],
      })),
    });
    // The move's click goes to its first piece, a tap to the other one; of a
    // step and a wall, the wall has the click, as on the site; of two steps,
    // the one that catches.
    const main =
      plan.pieces.find((p) => p.kind === "wall") ??
      plan.pieces.find((p) => steps[p.index].waiting) ??
      plan.pieces[0];
    const click = landCues.get(ply);
    if (main && click) {
      const early = landed - main.land;
      click.at = Math.max(0, click.at - early);
      click.hit -= early;
    }
    for (const p of plan.pieces.filter((q) => q !== main)) {
      const tap = moveClick(ply, p.kind === "wall", ply + 1);
      cue(
        {
          ...tap,
          gain: tap.gain * SECOND_TAP.gain,
          rate: tap.rate * SECOND_TAP.rate,
        },
        "tick",
        { at: p.land },
      );
    }
  }
  for (const { ply, at: landed } of turns
    .filter((t) => handOn(t.ply))
    .map((t) => ({ ply: t.ply, at: t.landed }))) {
    const terms = wallsOf(ply);
    if (terms.length === 0) continue;
    // The wall that the ply's one glow is about goes down last.
    const glows = eventsAt(ply).filter((e) => e.kind === "plant");
    const ordered = glows.length === 1;
    if (ordered && terms[0] === glows[0].wall) terms.reverse();
    const fast = fastRangeOf(ply) ?? fastRangeOf(ply - 1);
    const color = seatColors[REPLAYED.movers[ply]];
    const first = starts.findIndex((t) => t >= landed - 1e-6);
    let a = first;
    while (
      a > 0 &&
      handFree(a - 1) &&
      timeline[a - 1].ply >= ply - (fast ? 2 : 1)
    ) {
      a -= 1;
    }
    let b = first;
    while (b < timeline.length && handFree(b) && timeline[b].ply === ply) {
      b += 1;
    }
    const mine = hands.findLast((h) => h.color === color);
    const from = Math.max(
      handRoom({
        landed,
        free: starts[a],
        // A picture in the margin or the caption's place is not on the board.
        pictures: overlayWindows.filter(
          (w) => !OFF_BOARD.includes(w.place.where),
        ),
      }),
      mine?.end ?? 0,
      // A pause after the turn before (C111): its side is done.
      fast
        ? 0
        : (moveTimes.findLast((m) => m.at < landed - 1e-6)?.at ?? -1) +
            HAND_WAIT,
    );
    const least = HAND_IN_LEAST[terms.length];
    const lead = Math.max(0, Math.min(HAND_IN[terms.length], landed - from));
    if (!fast && lead < least - 1e-6) {
      // The first move comes after the starting position, whose beat has
      // the first ply's own pace.
      const before = moveTimes.findLast((m) => m.at < landed - 1e-6);
      const paced = before ? ply - 1 : ply;
      const hold =
        Math.ceil((from + least - (before?.at ?? starts[a])) * 20 - 1e-6) / 20;
      fault(
        "hand-short",
        ply,
        `the hand has ${lead.toFixed(2)} s to bring ${terms.join(" and ")} and needs ${least.toFixed(2)} s: ${hold > EDL_LIMITS.secondsPerMove[1] ? `shorten what plays on ply ${paced}` : `give ply ${paced} ${hold.toFixed(2)} secondsPerMove`}`,
        landed,
      );
    }
    // Under 0.1 s a wall it would only flash: the walls appear.
    if (lead < 0.1 * terms.length - 1e-6) continue;
    const out = Math.min(HAND_OUT, (starts[b] ?? videoSeconds) - landed);
    const plan = planHand({
      lines: terms.map(wallLine),
      landed,
      lead,
      out,
      before: pawnSpots.get(ply) ?? [],
      after: pawnSpots.get(ply + 1) ?? [],
      named: pointerLines
        .filter((p) => p.start < landed + out && p.end > landed - lead)
        .map((p) => pawnCell(REPLAYED.states[ply].pawns, p.player, p.piece))
        .filter(Boolean)
        .map((cell) => ({
          ...cellAt(cell),
          w: 0.6 * GRID.pitchX,
          h: 0.6 * GRID.pitchY,
        })),
      pitch: { x: GRID.pitchX, y: GRID.pitchY },
      view: viewOf(shots[first].state.zoom),
      ordered,
    });
    if (plan.swapped) terms.reverse();
    // The hand brings this turn's walls.
    turns.find((t) => t.ply === ply).walls = [];
    hands.push({
      ...plan,
      color,
      hand: `rgb(${accents[REPLAYED.movers[ply]].join(",")})`,
      wall: SITE_WALL_RGB[color],
    });
    log(
      `hand on ply ${ply}: ${terms.join(" ")} from the ${plan.enter} to the ${plan.leave}, arm ${plan.side} ${plan.turn}, ${lead.toFixed(2)} s in, ${out.toFixed(2)} s out${plan.wayShare > HAND_PAWN_SLIVER ? `, over ${(plan.wayShare * 100).toFixed(0)}% of a pawn on its way` : ""}`,
    );
    if (plan.pawnShare > HAND_PAWN_SLIVER) {
      fault(
        "hand-covers-pawn",
        ply,
        `the hand covers ${(plan.pawnShare * 100).toFixed(0)}% of a pawn as it sets ${terms.join(" and ")}: no side is free`,
        landed,
      );
    }
  }
  /** The narration's part of the mix (mix-loudness.mjs mixGraph). */
  const narrationMix =
    narrationLines.length > 0 && narrationLines.every((l) => !l.missing)
      ? {
          lines: narrationLines.map((l) => ({
            file: speechFile(l.key),
            gain: 10 ** (NARRATION_GAIN_DB / 20),
            at: l.start,
            rate: 1,
            meme: null,
          })),
          duck: narrationDucks(narrationLines),
          db: NARRATION_DUCK_DB,
          ramp: NARRATION_DUCK_RAMP,
        }
      : undefined;
  /*
    A still board right before the ending: the plain position held as the
    last thing before it (Wall Game Director, 2026-10-29: a still, silent
    board after the climax).
  */
  const endingIndex = timeline.findIndex((f) => f.kind === "ending");
  if (endingIndex > 0) {
    let from = endingIndex;
    while (from > 0 && timeline[from - 1].kind === "move") from -= 1;
    const still = starts[endingIndex] - starts[from];
    if (still >= STILL_BEFORE_ENDING_SECONDS - 1e-9) {
      fault(
        "still-before-ending",
        timeline[endingIndex - 1].ply,
        `the board holds still ${still.toFixed(1)} s right before the ending: a zoom on the last ply runs straight into it`,
        starts[from],
      );
    }
  }
  /*
    Each sound an EDL event names plays, when the event played (yZ87 vet
    F1, 2026-12-13: a lead path dropped its scratch-1 and the lint still
    listed it). Each event player cues its own sounds with cueEvent, which
    tags the cue with the event's index.
  */
  for (const span of eventSpans) {
    const ev = EVENTS[span.index];
    for (const name of [ev?.sound, ev?.forwardSound, ev?.nowSound]) {
      if (!name) continue;
      if (cues.some((c) => c.event === span.index && c.name === name)) continue;
      fault(
        "sound-unplayed",
        ev.ply,
        `the ${ev.kind} on ply ${ev.ply} names the sound ${name}, but the renderer never plays it: a renderer fault, not the list's`,
        span.start,
      );
    }
  }
  /*
    No sound at all: a stretch where no cue, no narration line and no music
    is heard. A
    cue is heard from its first to its last sample above SOUND_FLOOR_DB at
    its gain and rate (decoded at 8 kHz, once a file); the music from its
    start to its end, or to the video's end when it holds a bed.
  */
  const pcmOf = new Map();
  const pcm = (file) => {
    if (!pcmOf.has(file)) {
      const raw = existsSync(file)
        ? ff(["-i", file, "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"])
        : null;
      pcmOf.set(file, raw && new Int16Array(Uint8Array.from(raw).buffer));
    }
    return pcmOf.get(file);
  };
  const floor = 32768 * 10 ** (SOUND_FLOOR_DB / 20);
  const heard = [];
  const memeStarts = [];
  for (const c of cues) {
    const x = pcm(c.file);
    if (!x) {
      fault("sound-file", plyAt(c.at), `the sound ${c.file} is not here`, c.at);
      continue;
    }
    let first = -1;
    let last = -1;
    for (let i = 0; i < x.length; i += 1) {
      if (Math.abs(x[i]) * c.gain > floor) {
        if (first < 0) first = i;
        last = i;
      }
    }
    if (first >= 0) {
      heard.push([
        c.at + first / 8000 / c.rate,
        cueEnd(c, c.at + (last + 1) / 8000 / c.rate),
      ]);
    }
    if (c.meme && first >= 0) {
      let peak = 0;
      for (let i = first; i <= last; i += 1)
        peak = Math.max(peak, Math.abs(x[i]));
      const body = peak * 10 ** (SOUND_BODY_DB / 20);
      let i = first;
      while (Math.abs(x[i]) < body) i += 1;
      const loudAt = c.at + i / 8000 / c.rate;
      if (cutBeforeLoud(c, loudAt)) {
        fault(
          "sound-cut-quiet",
          plyAt(c.at),
          `soundSeconds ${c.cut} ends ${c.name} before its loud part, which starts ${(loudAt - c.at).toFixed(1)} s after the sound: give it more seconds, or pick another sound`,
          c.at,
        );
      } else {
        memeStarts.push({ name: c.name, at: loudAt });
      }
    }
    // The video's end cuts a long finish sound: the end fade only softens
    // the cut (Wall Game Director, 2026-10-29: VX's trombone-1 was cut
    // 1.6 s before its end).
    const cut = c.at + (last + 1) / 8000 / c.rate - videoSeconds;
    if (c.role === "finish" && first >= 0 && cut > FINISH_CUT_SECONDS) {
      fault(
        "finish-cut",
        plyAt(c.at),
        `the video's end cuts the finish sound ${c.name} ${cut.toFixed(1)} s before its end (${FINISH_CUT_SECONDS} s at most): ${(videoSeconds - c.at).toFixed(1)} s are free from its start to the end, so pick one of ${(videoSeconds - c.at + FINISH_CUT_SECONDS).toFixed(1)} s at most`,
        videoSeconds - END_FADE_SECONDS,
      );
    }
  }
  memeStarts.sort((a, b) => a.at - b.at);
  memeStarts.forEach((n, i) => {
    const m = memeStarts[i - 1];
    if (m && n.at - m.at < SOUNDS_APART_SECONDS) {
      fault(
        "sounds-together",
        plyAt(n.at),
        `${m.name} and ${n.name} start together (${(n.at - m.at).toFixed(2)} s apart, at ${m.at.toFixed(1)} s; ${SOUNDS_APART_SECONDS} s at least): move one of them, or drop one`,
        m.at,
      );
    }
  });
  const composedMusic = musicParts({
    beatStartAt,
    musicStart,
    musicEndAt: musicEndAt ?? videoSeconds,
    bed: wallz ? MUSIC_BED : 0,
  });
  for (const m of composedMusic) {
    heard.push([m.start, m.bed > 0 ? videoSeconds : m.endAt]);
  }
  // The puzzle's hold is quiet on purpose (playPuzzle).
  if (puzzleQuiet) heard.push(puzzleQuiet);
  // A narration line is heard from its start to its end: the voice fills a
  // stretch with no cue (6rF9 and lab1821 lints, 2026-12-21: the lint
  // warned of silences that the final mix's measure did not find).
  for (const l of narrationLines) {
    if (!l.missing) heard.push([l.start, l.end]);
  }
  heard.sort((a, b) => a[0] - b[0]);
  // The opening: from the VS hit to the first move, when the video has both.
  const opening =
    vsHitAt !== null && moveTimes.length > 0
      ? [vsHitAt, moveTimes[0].at]
      : null;
  let reach = 0;
  for (const [a, b] of [...heard, [videoSeconds, videoSeconds]]) {
    const inOpening = opening
      ? Math.min(a, opening[1]) - Math.max(reach, opening[0])
      : 0;
    if (a - reach > SILENCE_SECONDS) {
      fault(
        "silence",
        plyAt(reach),
        `no sound for about ${(a - reach).toFixed(1)} s, from ${reach.toFixed(1)} s to ${a.toFixed(1)} s`,
        reach,
      );
    } else if (inOpening > OPENING_SILENCE_SECONDS) {
      fault(
        "silence",
        plyAt(reach),
        `no sound for about ${inOpening.toFixed(1)} s between the VS hit and the first move (${OPENING_SILENCE_SECONDS} s at most), from ${Math.max(reach, opening[0]).toFixed(1)} s`,
        Math.max(reach, opening[0]),
      );
    }
    reach = Math.max(reach, b);
  }

  for (const w of crowdedWalks.values()) {
    fault(
      "walk-number-crowded",
      w.ply,
      `the number of a ${w.steps}-step walk has no free side beside its target (each is off the board, on the walk or by a pawn); it sits on the first side with no pawn, or across the last step`,
      w.at,
    );
  }

  /*
    --lint stops here, before any image is taken, and reports every fault
    with what the list holds. A render with faults stops here too, naming
    them all. In the video's order: placeOverlays finds its faults last.
  */
  /*
    --lint measures the meme sounds as a render's buildAudio does (the same
    cues and music, mix-loudness.mjs memeLoudness), so a list the render
    could not measure is named before a render, and the app can judge the
    levels from a lint (Wall Game Director, 2026-10-29). About 0.4 s a meme
    sound, so a lint only: a render measures its own mix.
  */
  let lintLoudness = null;
  if (LINT) {
    try {
      lintLoudness = memeLoudness({
        ffmpeg: FFMPEG,
        cues: mixCues(cues),
        totalSeconds: videoSeconds,
        music: composedMusic,
      });
    } catch (err) {
      const message = String(err.message ?? err).slice(0, 300);
      lintLoudness = { error: message };
      fault(
        "loudness",
        null,
        `the meme sounds cannot be measured, so a render's check fails: ${message}`,
        0,
      );
    }
  }
  // A Story is at most MAX_VIDEO_SECONDS (Wall Game PM, 2026-10-29: each
  // explain adds about 2.7 s).
  if (EDL && videoSeconds > MAX_VIDEO_SECONDS) {
    fault(
      "video-long",
      null,
      `the video is ${videoSeconds.toFixed(1)} s long; an Instagram Story holds ${MAX_VIDEO_SECONDS} s`,
      videoSeconds,
    );
  }
  faults.sort((a, b) => a.at - b.at);
  const videoFps = DRAFT ? DRAFT_FPS : FPS;
  /**
   * RESULT.timeline (timeline-frames.mjs videoTimeline) from the composed
   * moves and events, `played` cues and `music` parts (one per CUES).
   */
  const timelineOf = (played, music) =>
    videoTimeline({
      fps: videoFps,
      moves: moveTimes,
      events: eventSpans,
      sounds: [
        ...played.map((c) => ({ ...c, start: c.hit })),
        ...music.map((m, k) => ({
          name: CUES[k].track.slug,
          role: "music",
          start: m.start,
          event: null,
        })),
      ],
    });
  if (LINT) {
    const tally = (keys) => {
      const n = {};
      for (const k of keys) n[k] = (n[k] ?? 0) + 1;
      return n;
    };
    const events = EDL?.events ?? [];
    log(`lint: ${faults.length} fault(s), ${videoSeconds.toFixed(1)} s`);
    return {
      // As a render's RESULT.fromCache: false after a live capture (--capture).
      fromCache: Boolean(cached),
      captureSaved: Boolean(cached) || captureSaved,
      lint: {
        faults,
        notes,
        counts: {
          seconds: Number(videoSeconds.toFixed(2)),
          events: tally(events.map((e) => e.kind)),
          overlays: tally(
            events.filter((e) => e.kind === "overlay").map((e) => e.asset),
          ),
          sounds: EDL ? tally(edlSoundUses(EDL).map(([, key]) => key)) : {},
        },
        // As a render's RESULT.loudness, with no master: a lint mixes nothing.
        loudness: lintLoudness,
        /*
          The composed timeline, as a render's RESULT.timeline: every cue
          the list asks for and the music, so the director can time beats
          without a render (Video Editor (daily app), 2026-10-29).
        */
        timeline: timelineOf(cues, composedMusic),
        // Each narration line as it would play (narration.mjs).
        narration: narrationRecord(narrationLines, EDL?.narrator),
      },
      timings: {
        load: LOAD_SECONDS,
        capture: CAPTURE_SECONDS,
        compose: secondsSince(composeStarted),
      },
    };
  }
  const faultLine = (f) =>
    `ply ${f.ply ?? "-"}, ${f.at} s, ${f.kind}: ${f.message}`;
  for (const f of faults.filter((f) => !f.stops)) {
    log(`WARNING ${faultLine(f)}`);
  }
  const stopping = faults.filter((f) => f.stops);
  if (stopping.length > 0) {
    throw new Error(
      `the list has ${stopping.length} fault(s), so nothing was shot:\n  ${stopping.map(faultLine).join("\n  ")}`,
    );
  }

  /*
    The shoot pass: WORKERS Chromium processes, each with its own stage,
    screenshot one contiguous part of the images (shoot-workers.mjs). A part
    starts at a plain position, never inside an effect. A worker loads its
    part's images first, and paints the image before its part, so its first
    frame follows the same frame as in a serial run.
  */
  // Every overlay was placed (placeOverlays): a frame composed after that
  // with an overlay would be drawn without it, silently.
  const unplaced = shots.findIndex(
    (s) => s.state.overlay && s.state.overlay.place.where === undefined,
  );
  if (unplaced !== -1) {
    throw new Error(
      `image ${unplaced} carries an overlay that was never placed: it was composed after placeOverlays()`,
    );
  }
  /*
    The hands (hand.mjs): an image under one is cut into single frames, each
    with the hands of its second. They are no plain positions (rest), so no
    worker starts on one, as with the rings below.
  */
  /**
   * What a frame at second `t` shows of a turn that lands: the board without
   * the pawns that move (or with no old arrow), the steps' ways so far, the
   * walls as far as they have grown, and the pawns on their way.
   */
  const turnFrame = (turn, t) => {
    const steps = TURN_STEPS[turn.ply];
    const moving = stepsAt(steps, turn.pieces, t).map((m) => {
      const { step: s, k, at, way } = m;
      const step = {
        from: s.from,
        start: cellAt(s.way[0]),
        goal: cellAt(s.way[s.way.length - 1]),
        at,
        k,
      };
      const caught = s.waiting && capturePicture;
      return {
        way: s.way,
        k,
        ring: { player: s.player, type: s.type, at },
        arrow: k > 0 ? stepArrow(s, k < 1 ? way : null) : "",
        capture: caught
          ? {
              ...catchGlide({
                picture: catchPictures.gliding,
                mover: CATCH.moved === CATCH.hunter ? "cat" : "mouse",
                step,
                waiting: s.waiting,
              }),
              pounce: 1,
            }
          : null,
        // Off the middle of a cell that two pawns share.
        pawn: caught
          ? null
          : {
              src: fileUrl(PAWN_FILES.get(faceKey(s, turn.ply))),
              ...glideSpot({ ...step, to: s.to }),
            },
      };
    });
    const board =
      TURN_BOARDS?.gone[turn.ply] ??
      TURN_BOARDS?.plain[turn.ply] ??
      boardFrames[turn.ply];
    const capture = moving.find((m) => m.capture)?.capture;
    const resized = pawnsResized(turn.ply);
    return {
      board: fileUrl(board),
      ...(capture && { capture }),
      turn: {
        // Where the narration's ring finds them (pointerOn).
        moving: moving.map((m) => m.ring),
        arrows: moving.map((m) => m.arrow),
        // The pawns it passes stand over its arrow, as they do at rest.
        pawns: [
          ...pawnsOn(turn.ply)
            .filter(
              (p) =>
                !steps.some((s) => pawnKey(s) === pawnKey(p)) &&
                !(
                  capture &&
                  steps.some(
                    (s) => s.waiting && pawnKey(s.waiting) === pawnKey(p),
                  )
                ) &&
                steps.some((s) =>
                  s.way.some((c) => c.join() === p.cell.join()),
                ),
            )
            .map((p) => {
              // With the step that comes to its cell, or that leaves it.
              const by = moving.find((m) =>
                [m.way[0], m.way[m.way.length - 1]].some(
                  (c) => c.join() === p.cell.join(),
                ),
              );
              const middle = cellAt(p.cell);
              const { x, y, w, h } = by
                ? glideSpot({
                    from: p,
                    to: resized.find((r) => pawnKey(r) === pawnKey(p))?.to ?? p,
                    start: middle,
                    goal: middle,
                    at: middle,
                    k: by.k,
                  })
                : p;
              return {
                src: fileUrl(PAWN_FILES.get(faceKey(p, turn.ply))),
                x,
                y,
                w,
                h,
              };
            }),
          ...moving.flatMap((m) => m.pawn ?? []),
        ],
        walls: turn.pieces.flatMap((p) => {
          if (p.kind !== "wall") return [];
          const wall = turn.walls[p.index];
          const k = progressAt(p, t);
          return wall && k > 0
            ? [{ line: grownWall(wall.line, k), color: wall.color }]
            : [];
        }),
        groove: GROOVE,
        box: GRID_BOX,
      },
    };
  };
  // A walk drawn on a board stands for itself: no old arrow beside it.
  for (const s of shots) {
    const i = s.state.path && boardIndexOf.get(s.state.board);
    if (
      i &&
      TURN_BOARDS?.plain[i] &&
      !s.state.erase &&
      s.state.board !== introBoard
    ) {
      s.state = { ...s.state, board: fileUrl(TURN_BOARDS.plain[i]) };
    }
  }
  // The faces of a result that no move made, from the frame that shows it.
  const toldFrom = shots.findIndex(
    ({ state }) =>
      toldUrls.has(state.board) &&
      tellsResult(state, endingTimings[style.ending].impact),
  );
  if (toldFrom !== -1) {
    const after = (url) => toldUrls.get(url) ?? url;
    for (let i = toldFrom; i < shots.length; i += 1) {
      const { board, beat } = shots[i].state;
      if (!toldUrls.has(board)) continue;
      shots[i].state = {
        ...shots[i].state,
        board: after(board),
        ...(beat && {
          beat: {
            ...beat,
            board: after(beat.board),
            ...(beat.behind && { behind: after(beat.behind) }),
          },
        }),
      };
      // Not the encode check's: it knows this board by its picture as it lands.
      if (timeline[i].kind === "move") timeline[i].kind = "told";
    }
    log(
      `the faces of the result from ${timeline
        .slice(0, toldFrom)
        .reduce((sum, f) => sum + f.seconds, 0)
        .toFixed(2)} s: the first frame that shows it`,
    );
  }
  // A catcher that glided in is at its full size as it lands: no pounce.
  const glided = turns.some(
    (u) =>
      u.landed - u.start > 1 / FPS && TURN_STEPS[u.ply].some((s) => s.waiting),
  );
  for (const s of glided ? shots : []) {
    if (s.state.capture) {
      s.state = { ...s.state, capture: { ...s.state.capture, pounce: 1 } };
    }
  }
  if (turns.length > 0) {
    const cutShots = [];
    const cutTimeline = [];
    timeline.forEach((f, i) => {
      const from = starts[i];
      const to = from + f.seconds;
      const mine = hands.filter((h) => h.start < to && h.end > from);
      const turn = turns.find(
        (u) => u.start < to - 1e-6 && u.landed > from + 1e-6,
      );
      const edges = [from];
      if (mine.length > 0 || turn) {
        const last = frameAt(to, FPS);
        for (let n = frameAt(from, FPS) + 1; n < last; n += 1) {
          edges.push(n / FPS);
        }
      }
      edges.push(to);
      for (let k = 0; k + 1 < edges.length; k += 1) {
        const t = frameAt(edges[k], FPS) / FPS;
        const list = mine.flatMap((h) => {
          const at = handAt(h, t);
          return at
            ? [{ ...at, color: h.hand, wall: h.wall, pitch: h.pitch }]
            : [];
        });
        // The turn starts with its hand, or with its first piece.
        const lands =
          turn &&
          boardIndexOf.get(shots[i].state.board) === turn.ply &&
          t < turn.landed - 1e-6 &&
          (t >= turn.start - 1e-6 || list.length > 0)
            ? turnFrame(turn, t)
            : null;
        const on = list.length > 0 || lands !== null;
        const file =
          k === 0
            ? shots[i].file
            : shots[i].file.replace(/\.png$/, `-h${k}.png`);
        cutShots.push({
          state: on
            ? {
                ...shots[i].state,
                ...lands,
                ...(list.length > 0 && {
                  hands: { list, groove: GROOVE, box: GRID_BOX },
                }),
              }
            : shots[i].state,
          file,
          rest: !on && shots[i].rest && k === 0,
        });
        cutTimeline.push({
          ...f,
          // As a ringed plain position (below): not the encode check's.
          kind: on && ["move", "initial"].includes(f.kind) ? "hand" : f.kind,
          file,
          seconds: edges[k + 1] - edges[k],
        });
      }
    });
    shots.splice(0, shots.length, ...cutShots);
    timeline.splice(0, timeline.length, ...cutTimeline);
  }
  /*
    A replay ending plays the last move again as it was: its frames before
    the impact show the turn's own glide, which lands on the impact (Wall
    Game Director, 2026-12-26: "the viewer wants to see the catch again").
    A turn too long for the replay runs faster. No camera moves between its
    steps there, so they land PIECE_GAP apart after a lead zoom too.
  */
  const lastTurn = turns.find(
    (u) => u.ply === history.length - 1 && u.landed - u.start > 1 / FPS,
  );
  for (const s of lastTurn ? shots : []) {
    const e = s.state.ending;
    if (e?.kind !== "replay") continue;
    const { impact } = endingTimings.replay;
    const again = {
      ...lastTurn,
      ...planTurn({
        steps: TURN_STEPS[lastTurn.ply].length,
        // Not lastTurn.walls: it is empty when a hand brings them.
        walls: wallsOf(lastTurn.ply).length,
        landed: lastTurn.landed,
        room: lastTurn.landed - lastTurn.start,
      }),
    };
    const long = again.landed - again.start;
    const from = Math.max(REPLAY_STILL_SECONDS, impact - long);
    const k = Math.max(0, (e.t - from) / (impact - from));
    s.state = {
      ...s.state,
      ...(e.t < impact - 1e-6 && turnFrame(again, again.start + k * long)),
      ending: { ...e, before: null },
    };
  }
  /*
    The narration's pawn rings (pointerLines): an image a line starts or
    ends in is cut there, on a frame, so the ring shows from the line's
    first frame to its last; each piece in the line carries the ring. The
    cut pieces are not plain positions (rest), so no worker starts on one.
  */
  if (pointerLines.length > 0) {
    const frame = 1 / FPS;
    const cutShots = [];
    const cutTimeline = [];
    let at = 0;
    timeline.forEach((f, i) => {
      const from = at;
      const to = at + f.seconds;
      at = to;
      // The cut points inside this image, on the video's frames, each piece
      // at least one frame (allocateFrameRanges rounds the running time).
      const first = frameAt(from, FPS);
      const last = frameAt(to, FPS);
      const cuts = [
        ...new Set(
          pointerLines
            .flatMap((p) => [p.start, p.end])
            .map((t) => frameAt(t, FPS))
            .filter((n) => n > first && n < last),
        ),
      ]
        .sort((x, y) => x - y)
        .map((n) => n * frame);
      const edges = [from, ...cuts, to];
      for (let k = 0; k + 1 < edges.length; k += 1) {
        const mid = (edges[k] + edges[k + 1]) / 2;
        const p = pointerLines.find((q) => q.start <= mid && mid < q.end);
        const pointer = p ? pointerOn(p, i).pointer : null;
        const file =
          k === 0
            ? shots[i].file
            : shots[i].file.replace(/\.png$/, `-c${k}.png`);
        cutShots.push({
          state: pointer ? { ...shots[i].state, pointer } : shots[i].state,
          file,
          rest: pointer ? false : shots[i].rest && k === 0,
        });
        cutTimeline.push({
          ...f,
          // A ringed plain position is no longer the plain picture the
          // encode check compares a move with (verify-encoded-video.mjs).
          kind:
            pointer && (f.kind === "move" || f.kind === "initial")
              ? "pointer"
              : f.kind,
          file,
          seconds: edges[k + 1] - edges[k],
        });
      }
    });
    shots.splice(0, shots.length, ...cutShots);
    timeline.splice(0, timeline.length, ...cutTimeline);
  }
  const shotStart = Date.now();
  const composeSeconds = secondsSince(composeStarted);
  /*
    The frames of the video: one range of frames per image. A draft at
    DRAFT_FPS gives no frame to some images (most of them a 1/30 s frame of
    an effect); those are not shot. The stills of the contact sheet are shot
    all the same. At the full rate each image must have a frame, so a draft
    stops where its render would (VR1, review 241).
  */
  if (DRAFT) allocateFrameRanges(timeline, FPS);
  const encodedRanges = allocateFrameRanges(timeline, videoFps, {
    sample: DRAFT,
  });
  const shown = new Set(encodedRanges.map((r) => r.timelineIndex));
  const stillFiles = new Set(stills.map((st) => st.file));
  const toShoot = shots.filter(
    (st, i) => shown.has(i) || stillFiles.has(st.file),
  );
  // A part starts at a plain position, never inside an effect.
  const parts = partsOf(toShoot.length, WORKERS, (i) => toShoot[i].rest);
  await Promise.all(
    parts.map(async ([from, to]) => {
      const worker = await launchBrowser();
      try {
        const { page } = await openStage(worker);
        /*
          The screenshot goes through the DevTools protocol with
          optimizeForSpeed: a faster zlib setting, so a larger PNG of the
          same pixels (2026-10-26, 4090, 1080x1920: 49 ms a frame, against
          117 ms for page.screenshot). It waits for the fonts first, as
          page.screenshot does.
        */
        const cdp = await page.context().newCDPSession(page);
        const screenshot = async (file) => {
          await page.evaluate(() => document.fonts.ready);
          const { data } = await cdp.send("Page.captureScreenshot", {
            format: "png",
            optimizeForSpeed: true,
            // A draft is shot smaller; the page is laid out the same.
            ...(DRAFT && {
              clip: {
                x: 0,
                y: 0,
                width: layout.width,
                height: layout.height,
                scale: DRAFT_SCALE,
              },
            }),
          });
          writeFileSync(file, Buffer.from(data, "base64"));
        };
        await page.evaluate(
          preloadImages,
          fileUrlsIn(toShoot.slice(from, to).map((s) => s.state)),
        );
        if (from > 0) {
          await page.evaluate(
            (s) => window.__stage(s),
            toShoot[from - 1].state,
          );
        }
        for (let i = from; i < to; i += 1) {
          /*
            A picture whose src this frame sets can still be undecoded, also
            a preloaded one, and Chromium then paints nothing there, or the
            picture before it: on a busy 4090, 2 of 4 drafts of
            lab-2026-12-20-32 had such frames (2026-12-24: the REC clip gone
            for 2, an older board in 1). So each frame waits for the
            pictures it shows: an <img>, an <image> of an SVG, and a
            background, whose file an image of its own decodes.
          */
          await page.evaluate(async (s) => {
            window.__stage(s);
            const shown = (el) => el.checkVisibility();
            const files = [
              ...document.querySelectorAll('[style*="background-image"]'),
            ]
              .filter(shown)
              .map(
                (el) => /^url\("(.+)"\)$/.exec(el.style.backgroundImage)?.[1],
              )
              .filter(Boolean);
            const backgrounds = (window.__backgrounds ??= new Map());
            for (const url of files) {
              if (backgrounds.has(url)) continue;
              const img = new Image();
              img.src = url;
              backgrounds.set(url, img);
            }
            await Promise.all(
              [
                ...[...document.images].filter((img) =>
                  img.getAttribute("src"),
                ),
                ...[...document.querySelectorAll("image")].filter(
                  (img) => img.href.baseVal,
                ),
              ]
                .filter(shown)
                .concat(files.map((url) => backgrounds.get(url)))
                .map((img) => img.decode()),
            );
          }, toShoot[i].state);
          await screenshot(toShoot[i].file);
        }
      } finally {
        await worker.close();
      }
    }),
  );
  const shootSeconds = secondsSince(shotStart);
  const encodeStarted = Date.now();
  log(
    `${toShoot.length} images shot by ${parts.length} workers in ${shootSeconds}s${DRAFT ? ` (a draft: ${shots.length} composed)` : ""}`,
  );
  // Each image's hash, so two renders can be compared frame by frame.
  writeFileSync(
    join(work, "frame-hashes.json"),
    JSON.stringify(toShoot.map((s) => sha256Of(s.file))),
  );
  log(`${timeline.length} frames written`);

  /* ------------------------------------------------------------- encode -- */

  const totalSeconds = timeline.reduce((a, f) => a + f.seconds, 0);
  const frameSequence = join(work, "cfr");
  rmSync(frameSequence, { recursive: true, force: true });
  mkdirSync(frameSequence, { recursive: true });
  const encodedFrame = encodedRanges.at(-1)?.endFrame ?? 0;
  for (const range of encodedRanges) {
    for (let frame = range.startFrame; frame < range.endFrame; frame += 1) {
      linkSync(
        range.source,
        join(frameSequence, `v-${String(frame).padStart(6, "0")}.png`),
      );
    }
  }
  writeFileSync(
    join(work, "timeline-manifest.json"),
    JSON.stringify(
      { fps: videoFps, totalFrames: encodedFrame, ranges: encodedRanges },
      null,
      2,
    ),
  );

  const music = musicParts({
    beatStartAt,
    musicStart,
    musicEndAt: musicEndAt ?? totalSeconds,
    bed: wallz ? MUSIC_BED : 0,
  });
  let audioPath = null;
  /** Each meme sound against the bed; null when the video has no soundtrack. */
  let loudness = null;
  /** The cues the soundtrack holds; none in a silent video. */
  let mixed = [];
  /** RESULT.silence: the final track's silences (mix-loudness.mjs). */
  let silence = null;
  const audioStarted = Date.now();
  if (AUDIO) {
    try {
      ({ audioPath, loudness, mixed } = buildAudio({
        cues,
        totalSeconds,
        music,
        work,
        narration: narrationMix,
      }));
      for (const m of loudness?.memes ?? []) {
        log(
          `meme ${m.key} at ${m.at}s: ${m.memeLufs} LUFS, bed ${m.bedLufs ?? "silent"}, ${m.overLU ?? "-"} LU over`,
        );
      }
      if (loudness?.error) log(`meme loudness not measured: ${loudness.error}`);
      if (loudness?.master) {
        const { gainDb, lufs, truePeakDbtp } = loudness.master;
        log(
          `master: ${lufs} LUFS, true peak ${truePeakDbtp} dBTP (gain ${gainDb} dB)`,
        );
      }
      // The silences a viewer hears, on the final track: reported for the
      // check and the vet, never a render failure (Wall Game PM, 2026-10-29).
      if (audioPath) {
        try {
          const gaps = measureSilences(FFMPEG, audioPath, totalSeconds);
          silence = {
            floorDbfs: SILENCE_FLOOR_DBFS,
            gaps,
            over: silencesOverRules(gaps, opening, puzzleQuiet),
          };
          for (const g of silence.over) {
            log(
              `silence ${g.start}-${g.end} s: ${g.seconds} s, over ${g.rule} s`,
            );
          }
        } catch (err) {
          silence = { error: String(err.message ?? err).slice(0, 300) };
        }
      }
      log(
        music.length > 0
          ? `soundtrack built, with music under the effects (${music.map((m) => m.file).join(", then ")})`
          : "soundtrack built from the site's own effects",
      );
    } catch (err) {
      // A daily video plays exactly its list, so it never ships silent: any
      // audio failure (a missing file, an ffmpeg error) fails the render
      // with no MP4 (Video Reviewer 1, review 39). A hand render without an
      // EDL still falls back to a silent video.
      if (EDL) throw err;
      log(
        `soundtrack failed, writing a silent video instead: ${String(err.message ?? err).slice(0, 200)}`,
      );
    }
  }

  /**
   * H.264 in mp4, yuv420p, faststart. Chosen because it is the one combination
   * every platform accepts without transcoding it a second time, and the one a
   * phone will upload without complaint. `nvenc` makes the same stream on the
   * 4090's encoder instead of the CPU.
   */
  const codecArgs =
    ENCODER === "nvenc"
      ? [
          "-c:v",
          "h264_nvenc",
          "-profile:v",
          "high",
          "-preset",
          "p7",
          "-tune",
          "hq",
          "-rc",
          "vbr",
          "-cq",
          "19",
          "-b:v",
          "0",
        ]
      : [
          "-c:v",
          "libx264",
          "-profile:v",
          "high",
          "-preset",
          "slow",
          "-crf",
          "20",
        ];
  log(`soundtrack in ${secondsSince(audioStarted)}s`);
  const mp4Started = Date.now();
  mkdirSync(dirname(out), { recursive: true });
  ff([
    "-framerate",
    String(videoFps),
    "-i",
    join(frameSequence, "v-%06d.png"),
    ...(audioPath ? ["-i", audioPath] : []),
    "-vf",
    "format=yuv420p",
    ...codecArgs,
    "-movflags",
    "+faststart",
    "-frames:v",
    String(encodedFrame),
    ...(audioPath ? ["-c:a", "copy"] : []),
    out,
  ]);

  // A draft is not checked: its frames are smaller than the board box the
  // check crops, and it is never posted.
  if (DRAFT) {
    log("a draft: the video is not checked frame by frame");
  } else {
    const encodedReport = verifyEncodedVideo({
      ffmpeg: FFMPEG,
      video: out,
      framePattern: join(frameSequence, "v-%06d.png"),
      fps: FPS,
      ranges: encodedRanges,
      crop: encodedBoardRect,
    });
    writeFileSync(
      join(work, "encoded-verification.json"),
      JSON.stringify(encodedReport, null, 2),
    );
  }

  log(`MP4 written and checked in ${secondsSince(mp4Started)}s`);
  const sheet = wallz ? await writeContactSheet(stills, out) : null;
  for (const f of readdirSync(work)) {
    if (/^f-\d+\.png$/.test(f)) unlinkSync(join(work, f));
  }
  rmSync(frameSequence, { recursive: true, force: true });

  const bytes = statSync(out).size;
  log(`shake geometry before vs after: ${shakeGeometryVerdict}`);
  log(`wrote ${out}`);
  log(
    `${layout.width}x${layout.height}, ${totalSeconds.toFixed(1)}s, ${(bytes / 1e6).toFixed(1)} MB, ${pace}s per move`,
  );
  return {
    /*
      Seconds per step (crew.mjs prints them): load and capture are the
      run's, once for every style; compose (until the shoot pass), shoot and
      encode (with its checks) are this style's. The total is added as the
      run ends.
    */
    timings: {
      load: LOAD_SECONDS,
      capture: CAPTURE_SECONDS,
      compose: composeSeconds,
      shoot: shootSeconds,
      encode: secondsSince(encodeStarted),
    },
    mp4: out,
    bytes,
    sha256: sha256Of(out),
    durationSeconds: Number((encodedFrame / videoFps).toFixed(3)),
    /** A draft (--draft): smaller, fewer frames, not checked; never posted. */
    draft: DRAFT,
    effect: styleName,
    /**
     * The music cues that played: each track by slug, its first ply and the
     * second it starts in the video; null with --no-music.
     */
    music:
      CUES.length > 0
        ? CUES.map((c, k) => ({
            fromPly: c.fromPly,
            track: c.track.slug,
            at: Number(music[k].start.toFixed(2)),
          }))
        : null,
    /** True when the capture came from the cache: the render added no view. */
    fromCache: Boolean(cached),
    /** The plies a --plies preview played, or null for a full render. */
    preview: PLY_WINDOW,
    /*
      The narrator's lines as they played (narration.mjs narrationRecord):
      the item's render.narration, which the posters read to set each
      platform's AI flag. Null in a video with no narration.
    */
    narration:
      audioPath && narrationMix
        ? narrationRecord(narrationLines, EDL?.narrator)
        : null,
    timeline: timelineOf(mixed, audioPath ? music : []),
    sound: wallz
      ? `vs=${sounds[style.vsSound]?.name ?? "none"},finish=${sounds.finish.name}`
      : `shake=${sounds.shake.name},win=${sounds.win.name}`,
    /*
      The daily app checks the played ending against its pick, and the EDL
      hash against the EDL it approved; the sheet is for the director.
    */
    ...(wallz && {
      ending: LAST_BOARD === history.length ? style.ending : null,
      // No hash on a preview: the daily app accepts only its EDL's hash.
      edlSha256: PLY_WINDOW ? null : EDL_SHA256,
      sheet,
      layout: {
        frame: DAILY_FRAME,
        boxes: layoutBoxes,
        captionText,
        grid: layoutGrid,
      },
      /*
        The credit line on the video's ending (the box is layout.boxes.credit):
        the end card's words, never post text (Nil, 2026-11-27). Null in a
        render with no EDL.
      */
      credit: creditText
        ? {
            text: CREDIT,
            lines: creditText.lines,
            width: creditText.width,
            size: creditText.size,
          }
        : null,
      loudness,
      silence,
    }),
  };
};

const results = [];
for (const styleName of STYLE_NAMES) {
  const started = Date.now();
  results.push(await renderStyle(styleName));
  log(
    `style ${styleName} composed and encoded in ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
}
await browser.close();
log(`replay requests over the whole run: ${replayRequests()}`);
if (replayRequests() !== (cached ? 0 : 1)) {
  log(
    `WARNING: expected ${cached ? "no" : "one"} replay request, saw ${replayRequests()}`,
  );
}

for (const f of readdirSync(WORK)) {
  if (/^board-\d+\.png$/.test(f)) unlinkSync(join(WORK, f));
}

/*
  One RESULT line per style, and nothing else on stdout when --log is set:
  the dashboard parses these. Written past console.log on purpose, because
  --log sends console.log to the file.
*/
const runSeconds = secondsSince(RUN_STARTED);
for (const r of results) {
  r.timings.total = runSeconds;
  process.stdout.write(`RESULT ${JSON.stringify(r)}\n`);
}
