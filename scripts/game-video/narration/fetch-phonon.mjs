/**
 * Fill narrate.mjs PHONON_DIR with the Phonon narrators' weights
 * (narration.mjs PHONON_MODEL and PHONON_VOICES), each from its revision
 * on Hugging Face and kept only with its pinned sha256. A file that is
 * there with its hash stays. Needed once, or on a new office box.
 *
 *   node scripts/game-video/narration/fetch-phonon.mjs
 */
import { createHash } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PHONON_MODEL, PHONON_VOICES } from "../narration.mjs";
import { fileProblem, PHONON_DIR } from "./narrate.mjs";

const REPOS = [
  {
    under: "mimi/",
    url: "gradium/phonon-mimi/resolve/33519be1a8e61c6fa00c6e154e2d38e76a367919/",
  },
  {
    under: "voices/",
    url: "gradium/phonon-voices/resolve/48cc4f312168a83651a71485b58640f09ad4bc36/voices/",
  },
  {
    under: "",
    url: "gradium/phonon-31m-en/resolve/0a1604157a6c659480e779361a61f809451d0d49/",
  },
];
/**
 * processor_config.json names its codec by its repo; the container has no
 * network, so ours names the mounted folder. The sha256 is of the original.
 */
const PROCESSOR = {
  file: "processor_config.json",
  sha256: "1ba08d75f0aba95fb494e8264e65e6b3e6b0b50981e1d49f183cb70eed58cfee",
  from: /("audio_tokenizer_name_or_path": )"[^"]*"/,
  to: '$1"/m/mimi"',
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const wanted = {
  ...PHONON_MODEL.files,
  ...Object.fromEntries(
    Object.values(PHONON_VOICES).map((v) => [v.file, v.sha256]),
  ),
};

for (const [file, want] of Object.entries(wanted)) {
  const path = join(PHONON_DIR, file);
  if ((await fileProblem(path, want)) === null) {
    console.log(`have ${file}`);
    continue;
  }
  const repo = REPOS.find((r) => file.startsWith(r.under));
  const url = `https://huggingface.co/${repo.url}${file.slice(repo.under.length)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "model-fetch" },
    signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  let bytes = Buffer.from(await res.arrayBuffer());
  if (file === PROCESSOR.file) {
    if (sha256(bytes) !== PROCESSOR.sha256) {
      throw new Error(`${url} is not the ${file} this script edits`);
    }
    bytes = Buffer.from(
      bytes.toString("utf8").replace(PROCESSOR.from, PROCESSOR.to),
    );
  }
  if (sha256(bytes) !== want) {
    throw new Error(`${url} has sha256 ${sha256(bytes)}, not ${want}`);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.part`, bytes);
  renameSync(`${path}.part`, path);
  console.log(`fetched ${file} (${bytes.length} bytes)`);
}
