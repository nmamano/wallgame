/**
 * The office box's half of the narration (narration.mjs): make the speech
 * of an edit list's lines, before its job goes to the 4090.
 *
 * Each line becomes <dir>/<narrationKey>.wav: af_heart's by tts.py in the
 * venv of requirements.txt; a Phonon narrator's by phonon/phonon.py in a
 * container (phonon/Dockerfile), then set to its level by ffmpeg; a line of a
 * narrator of narration.mjs TAKEN_VOICES is a take that the Director puts
 * there (--take), and a list with a missing one stops. A file
 * that is there already is not made again (the key is a hash of all that
 * makes its sound). The model files are checked against narration.mjs
 * before any line is made, so no speech comes from other weights. When a
 * narrator cannot speak, this fails: it never takes another voice (Wall
 * Game PM, 2026-12-22).
 *
 *   node scripts/game-video/narration/narrate.mjs --edl <edl.json> [--out DIR]
 *
 * prints {dir, files: {key: path}} as one JSON line. A hand lint on the
 * 4090 kit then needs the files there and --narration-dir on the renderer.
 *
 *   node scripts/game-video/narration/narrate.mjs --take <cut.wav> \
 *     --narrator sulafat --text "<the line, as in the list>" [--replace]
 *
 * sets a take (cut to its speech, heard by its maker) to the narration's
 * level and stores it under its key. --replace: in the place of an older
 * take, which stays beside it as <key>.wav.old-<time>.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMain } from "../is-main.mjs";
import {
  NARRATION_LINE_LUFS,
  NARRATION_MODEL,
  NARRATION_PEAK_DBFS,
  PHONON_MODEL,
  PHONON_VOICES,
  TAKEN_VOICES,
  narrationKey,
  phononJob,
  ttsJob,
} from "../narration.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
/** The venv, the speech cache: outside every checkout, on the office box. */
export const TTS_HOME = join(homedir(), "nil/wallgame-video-tts");
export const TTS_PYTHON =
  process.env.WALLGAME_TTS_PYTHON ?? join(TTS_HOME, "venv/bin/python");
export const SPEECH_CACHE = join(TTS_HOME, "speech");
export const MODEL_DIR = join(REPO, "assets/narration");
const TTS_SCRIPT = join(HERE, "tts.py");
/** The Phonon weights (fetch-phonon.mjs fills it). */
export const PHONON_DIR = join(TTS_HOME, "phonon");
const PHONON_SCRIPT = join(HERE, "phonon/phonon.py");
/**
 * How long one list's lines may take to make. On a busy box a Phonon line
 * took up to 44 s (Worker 1, 2026-12-22), and a list has up to 7.
 */
const SPEAK_MS = 600_000;

const sha256File = (path) =>
  new Promise((done, failed) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", failed)
      .on("end", () => done(hash.digest("hex")));
  });

/** Why `path` is not the pinned file, or null when it is. */
export const fileProblem = async (path, want) => {
  if (!existsSync(path)) {
    return `the narration model file ${path} is missing (narration/README.md)`;
  }
  const got = await sha256File(path);
  return got === want
    ? null
    : `the narration model file ${path} has sha256 ${got}, not ${want}`;
};

/** Throws unless every file of `files` is in `dir` with its pinned sha256. */
export const checkModel = async (
  dir = MODEL_DIR,
  files = NARRATION_MODEL.files,
) => {
  for (const [name, want] of Object.entries(files)) {
    const problem = await fileProblem(join(dir, name), want);
    if (problem) throw new Error(problem);
  }
};

/** Throws with the end of what a failed command said. */
const checkRun = (run, what) => {
  if (run.status === 0) return;
  throw new Error(
    `${what} failed (${run.error?.message ?? `exit ${run.status}`}): ${String(run.stderr).trim().split("\n").slice(-3).join(" | ").slice(0, 400)}`,
  );
};

/** af_heart's lines, by tts.py in its venv, into `dir`. */
const speakKokoro = async (lines, { dir, python, modelDir }) => {
  await checkModel(modelDir);
  const run = spawnSync(python, ["-I", TTS_SCRIPT, modelDir, dir], {
    input: JSON.stringify(ttsJob(lines)),
    encoding: "utf8",
    timeout: SPEAK_MS,
  });
  checkRun(run, "tts.py");
};

/** A speech file's loudness (LUFS, integrated). */
const lufsOf = (file) => {
  const run = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-nostats",
      "-i",
      file,
      "-af",
      "ebur128",
      "-f",
      "null",
      "-",
    ],
    { encoding: "utf8" },
  );
  checkRun(run, "the loudness of a line");
  const lufs = Number(
    /I:\s+(-?[\d.]+) LUFS\s+Threshold/.exec(
      run.stderr.split("Summary:").at(-1),
    )?.[1],
  );
  if (!Number.isFinite(lufs) || lufs <= -70) {
    throw new Error(`no loudness to measure in ${file}`);
  }
  return lufs;
};

/**
 * Set the raw line `from` to NARRATION_LINE_LUFS and write it to `to`, by
 * way of `part`. The limiter that holds the peak takes some loudness back,
 * so the gain is found in a few steps.
 */
const LEVEL_TRIES = 6;
const LEVEL_CLOSE = 0.1;
const LEVEL_MOST_OFF = 0.5;
const levelLine = (from, part, to) => {
  const limit = 10 ** (NARRATION_PEAK_DBFS / 20);
  let gain = NARRATION_LINE_LUFS - lufsOf(from);
  let off = Infinity;
  for (let i = 0; i < LEVEL_TRIES && Math.abs(off) > LEVEL_CLOSE; i += 1) {
    const run = spawnSync(
      "ffmpeg",
      [
        ...["-v", "error", "-y", "-i", from, "-map_metadata", "-1", "-af"],
        `volume=${gain.toFixed(2)}dB,alimiter=limit=${limit.toFixed(4)}:attack=2:release=60:level=0:latency=1`,
        ...["-c:a", "pcm_s16le", "-ac", "1", "-bitexact", "-f", "wav", part],
      ],
      { encoding: "utf8" },
    );
    checkRun(run, "the level of a line");
    off = NARRATION_LINE_LUFS - lufsOf(part);
    gain += off;
  }
  if (Math.abs(off) > LEVEL_MOST_OFF) {
    throw new Error(
      `a line stays ${Math.abs(off).toFixed(1)} dB off ${NARRATION_LINE_LUFS} LUFS under the peak limit`,
    );
  }
  renameSync(part, to);
};

/**
 * Run phonon.py for `job` (narration.mjs phononJob) and set each line's
 * level: `dir`/<key>.wav. The container has the weights
 * read-only and one empty folder to write to, and nothing else of this
 * box: no network, no root, no capability, 3 CPUs at low weight, 4 GB
 * (Wall Game PM's and the Warden's rules, 2026-12-22).
 */
export const runPhonon = (job, { narrator, dir, docker, phononDir }) => {
  // Ours alone. The container sees only `raw` in it: our own files stay out
  // of there, as a link it left at their name would send them elsewhere.
  const work = mkdtempSync(join(dir, ".phonon-"));
  const raw = join(work, "out");
  const name = `wallgame-narrator-${work.slice(-6)}`;
  try {
    mkdirSync(raw);
    chmodSync(raw, 0o777);
    const run = spawnSync(
      docker,
      [
        ...["run", "--rm", "-i", "--init", "--pull", "never", "--name", name],
        ...["--network", "none", "--user", "65534:65534", "--read-only"],
        ...["--cap-drop", "ALL", "--security-opt", "no-new-privileges"],
        ...["--pids-limit", "256", "--tmpfs", "/tmp:size=256m"],
        ...["--cpus", String(job.threads), "--cpu-shares", "256"],
        ...["--memory", "4g", "--memory-swap", "4g"],
        ...["-e", "HOME=/tmp", "-e", "HF_HUB_OFFLINE=1"],
        ...["-e", `OMP_NUM_THREADS=${job.threads}`],
        ...["-v", `${phononDir}:/m:ro`, "-v", `${raw}:/out`],
        ...[PHONON_MODEL.image, "python", "-I", "-c"],
        readFileSync(PHONON_SCRIPT, "utf8"),
      ],
      { input: JSON.stringify(job), encoding: "utf8", timeout: SPEAK_MS },
    );
    // A time-out ends the docker client; the container runs on.
    if (run.error) spawnSync(docker, ["rm", "-f", name]);
    checkRun(
      run,
      `the narrator ${narrator} (image ${PHONON_MODEL.image}, narration/README.md)`,
    );
    for (const { key, text } of job.lines) {
      const file = join(raw, `${key}.wav`);
      if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`the narrator ${narrator} made no file for "${text}"`);
      }
      levelLine(file, join(work, "part.wav"), join(dir, `${key}.wav`));
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

/** A Phonon narrator's lines into `dir`, from checked weights. */
const speakPhonon = async (lines, narrator, { dir, docker, phononDir }) => {
  const voice = PHONON_VOICES[narrator];
  await checkModel(phononDir, {
    ...PHONON_MODEL.files,
    [voice.file]: voice.sha256,
  });
  runPhonon(phononJob(lines, narrator), { narrator, dir, docker, phononDir });
};

/**
 * Store a finished take of a TAKEN_VOICES narrator's line, at the one level
 * of the lines, as `dir`/<key>.wav; returns its path. A line that has a take
 * keeps it unless `replace`; the older one then stays as <key>.wav.old-<time>,
 * as no tool can make it again.
 * @param {string} file the take, cut to its speech
 * @param {{ narrator: string, text: string, dir?: string, replace?: boolean }} line
 */
export const takeLine = (
  file,
  { narrator, text, dir = SPEECH_CACHE, replace = false },
) => {
  if (!Object.hasOwn(TAKEN_VOICES, narrator)) {
    throw new Error(
      `only the lines of ${Object.keys(TAKEN_VOICES).join(", ")} come as takes, not ${JSON.stringify(narrator)}'s`,
    );
  }
  const to = join(dir, `${narrationKey({ text }, narrator)}.wav`);
  if (existsSync(to) && !replace) {
    throw new Error(`"${text}" has a take, ${to}: --replace takes its place`);
  }
  mkdirSync(dir, { recursive: true });
  const work = mkdtempSync(join(dir, ".take-"));
  try {
    const ready = join(work, "take.wav");
    levelLine(file, join(work, "part.wav"), ready);
    if (existsSync(to)) {
      const time = new Date().toISOString().replace(/[-:]/g, "");
      renameSync(to, `${to}.old-${time}`);
    }
    renameSync(ready, to);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return to;
};

/**
 * The speech files of an edit list's narration, made where missing:
 * {key: path}.
 * @param {{ narration?: { text: string, speed?: number }[], narrator?: string }} edl
 * @param {{ dir?: string, python?: string, modelDir?: string,
 *           docker?: string, phononDir?: string }} [options]
 */
export const makeSpeech = async (
  { narration = [], narrator },
  {
    dir = SPEECH_CACHE,
    python = TTS_PYTHON,
    modelDir = MODEL_DIR,
    docker = "docker",
    phononDir = PHONON_DIR,
  } = {},
) => {
  const fileOf = (line) => join(dir, `${narrationKey(line, narrator)}.wav`);
  const missing = narration.filter((line) => !existsSync(fileOf(line)));
  if (missing.length > 0 && Object.hasOwn(TAKEN_VOICES, narrator ?? "")) {
    throw new Error(
      `no take of ${missing.length === 1 ? "a line" : `${missing.length} lines`} by ${narrator}: ${missing.map((l) => `"${l.text}" (${fileOf(l)})`).join("; ")}; the Director makes them (narrate.mjs --take)`,
    );
  }
  if (missing.length > 0) {
    mkdirSync(dir, { recursive: true });
    if (narrator === undefined) {
      await speakKokoro(missing, { dir, python, modelDir });
    } else {
      await speakPhonon(missing, narrator, { dir, docker, phononDir });
    }
    for (const line of missing) {
      if (!existsSync(fileOf(line))) {
        throw new Error(`the narrator made no file for "${line.text}"`);
      }
    }
  }
  return Object.fromEntries(
    narration.map((line) => [narrationKey(line, narrator), fileOf(line)]),
  );
};

if (isMain(import.meta)) {
  const { values } = parseArgs({
    options: {
      edl: { type: "string" },
      out: { type: "string" },
      take: { type: "string" },
      narrator: { type: "string" },
      text: { type: "string" },
      replace: { type: "boolean" },
    },
  });
  const { edl, take, narrator, text, replace } = values;
  if (take ? edl || !narrator || !text : !edl) {
    console.error(
      'usage: narrate.mjs --edl <edl.json> [--out DIR]\n       narrate.mjs --take <cut.wav> --narrator NAME --text "LINE" [--replace] [--out DIR]',
    );
    process.exit(2);
  }
  const dir = resolve(values.out ?? SPEECH_CACHE);
  try {
    if (take) {
      console.log(takeLine(take, { narrator, text, dir, replace }));
    } else {
      const list = JSON.parse(readFileSync(edl, "utf8"));
      const files = await makeSpeech(list, { dir });
      console.log(JSON.stringify({ dir, files }));
    }
  } catch (err) {
    console.error(String(err.message ?? err));
    process.exit(1);
  }
}
