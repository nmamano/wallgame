/**
 * The office box's half of the narration (narration.mjs): make the speech
 * of an edit list's lines, before its job goes to the 4090.
 *
 * Each line becomes <dir>/<narrationKey>.wav, made by tts.py in the venv
 * of requirements.txt. A file that is there already is not made again (the
 * key is a hash of all that makes its sound). The model files are checked
 * against narration.mjs NARRATION_MODEL before any line is made, so no
 * speech comes from other weights.
 *
 *   node scripts/game-video/narration/narrate.mjs --edl <edl.json> [--out DIR]
 *
 * prints {dir, files: {key: path}} as one JSON line. A hand lint on the
 * 4090 kit then needs the files there and --narration-dir on the renderer.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isMain } from "../is-main.mjs";
import { NARRATION_MODEL, narrationKey, ttsJob } from "../narration.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
/** The venv, the speech cache: outside every checkout, on the office box. */
export const TTS_HOME = join(homedir(), "nil/wallgame-video-tts");
export const TTS_PYTHON =
  process.env.WALLGAME_TTS_PYTHON ?? join(TTS_HOME, "venv/bin/python");
export const SPEECH_CACHE = join(TTS_HOME, "speech");
export const MODEL_DIR = join(REPO, "assets/narration");
const TTS_SCRIPT = join(HERE, "tts.py");

const sha256File = (path) =>
  new Promise((done, failed) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", failed)
      .on("end", () => done(hash.digest("hex")));
  });

/** Throws unless every model file is there with its pinned sha256. */
export const checkModel = async (modelDir = MODEL_DIR) => {
  for (const [name, want] of Object.entries(NARRATION_MODEL.files)) {
    const path = join(modelDir, name);
    if (!existsSync(path)) {
      throw new Error(
        `the narration model file ${path} is missing (narration/README.md)`,
      );
    }
    const got = await sha256File(path);
    if (got !== want) {
      throw new Error(
        `the narration model file ${path} has sha256 ${got}, not ${want}`,
      );
    }
  }
};

/**
 * The speech files of `lines`, made where missing: {key: path}.
 * @param {{ text: string, speed?: number }[]} lines
 * @param {{ dir?: string, python?: string, modelDir?: string }} [options]
 */
export const makeSpeech = async (
  lines,
  { dir = SPEECH_CACHE, python = TTS_PYTHON, modelDir = MODEL_DIR } = {},
) => {
  const job = ttsJob(lines);
  const files = Object.fromEntries(
    job.lines.map((l) => [l.key, join(dir, `${l.key}.wav`)]),
  );
  const missing = job.lines.filter((l) => !existsSync(files[l.key]));
  if (missing.length > 0) {
    await checkModel(modelDir);
    mkdirSync(dir, { recursive: true });
    const run = spawnSync(python, ["-I", TTS_SCRIPT, modelDir, dir], {
      input: JSON.stringify({ ...job, lines: missing }),
      encoding: "utf8",
      timeout: 300_000,
    });
    if (run.status !== 0) {
      throw new Error(
        `tts.py failed (${run.error?.message ?? `exit ${run.status}`}): ${String(run.stderr).trim().split("\n").slice(-3).join(" | ").slice(0, 400)}`,
      );
    }
    for (const l of missing) {
      if (!existsSync(files[l.key])) {
        throw new Error(`tts.py made no file for "${l.text}"`);
      }
    }
  }
  return files;
};

/** The keys of an edit list's narration, in its order (none: []). */
export const narrationKeys = (edl) =>
  (edl.narration ?? []).map((line) => narrationKey(line));

if (isMain(import.meta)) {
  const { values } = parseArgs({
    options: { edl: { type: "string" }, out: { type: "string" } },
  });
  if (!values.edl) {
    console.error("usage: narrate.mjs --edl <edl.json> [--out DIR]");
    process.exit(2);
  }
  const edl = JSON.parse(readFileSync(values.edl, "utf8"));
  const dir = resolve(values.out ?? SPEECH_CACHE);
  try {
    const files = await makeSpeech(edl.narration ?? [], { dir });
    console.log(JSON.stringify({ dir, files }));
  } catch (err) {
    console.error(String(err.message ?? err));
    process.exit(1);
  }
}
