import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  NARRATION_LINE_LUFS,
  PHONON_MODEL,
  narrationKey,
  phononJob,
} from "../narration.mjs";
import { testTmp } from "../test-tmp";
import { makeSpeech, runPhonon, takeLine } from "./narrate.mjs";

const TEST_TMP = testTmp();

/** A file's loudness (LUFS, integrated). */
const lufsOf = (file: string) => {
  const said = Bun.spawnSync([
    ...["ffmpeg", "-hide_banner", "-nostats", "-i", file],
    ...["-af", "ebur128", "-f", "null", "-"],
  ]).stderr.toString();
  return Number(/I:\s+(-?[\d.]+) LUFS/.exec(said.split("Summary:")[1])?.[1]);
};

/**
 * A docker that keeps its arguments and does `body` with $out, the folder
 * mounted at /out. No test runs a container.
 */
const fakeDocker = (body: string) => {
  const dir = TEST_TMP.dir("narrate-");
  const docker = join(dir, "docker");
  writeFileSync(
    docker,
    `#!/usr/bin/env bash
[ "$1" = rm ] && exit 0
printf '%s\\n' "$@" > ${dir}/args
cat > ${dir}/job.json
for a in "$@"; do case $a in *:/out) out=\${a%:/out};; esac; done
${body}
`,
  );
  chmodSync(docker, 0o755);
  const speech = join(dir, "speech");
  mkdirSync(speech);
  return { dir, docker, speech };
};
const lines = [{ text: "two walls." }];
const key = narrationKey(lines[0], "zoey");
const run = (box: ReturnType<typeof fakeDocker>) =>
  runPhonon(phononJob(lines, "zoey"), {
    narrator: "zoey",
    dir: box.speech,
    docker: box.docker,
    phononDir: "/weights",
  });

describe("a Phonon narrator's lines (narrate.mjs)", () => {
  test("a quiet line comes out at the one level, from a container with its limits", () => {
    const box = fakeDocker(
      `ffmpeg -v error -f lavfi -i "sine=f=300:r=24000:d=1.5,volume=-20dB" -c:a pcm_f32le $out/${key}.wav`,
    );
    run(box);
    expect(readdirSync(box.speech)).toEqual([`${key}.wav`]);
    const lufs = lufsOf(join(box.speech, `${key}.wav`));
    expect(Math.abs(lufs - NARRATION_LINE_LUFS)).toBeLessThanOrEqual(0.2);
    const args = readFileSync(join(box.dir, "args"), "utf8");
    for (const limit of [
      "--network\nnone\n",
      "--user\n65534:65534\n",
      "--cap-drop\nALL\n",
      "no-new-privileges\n",
      "--read-only\n",
      "--cpus\n3\n",
      "--memory\n4g\n",
      "--pull\nnever\n",
      "/weights:/m:ro\n",
      `${PHONON_MODEL.image}\n`,
    ]) {
      expect(args).toContain(limit);
    }
    expect(args.match(/^-v$/gm)).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(box.dir, "job.json"), "utf8"))).toEqual(
      phononJob(lines, "zoey"),
    );
  });

  test("a failed container, or one that makes no file, stops with the voice's name and leaves nothing", () => {
    const broken = fakeDocker(`echo "No such image" >&2; exit 125`);
    expect(() => run(broken)).toThrow(
      /the narrator zoey \(image wallgame-narrator:\d+.*No such image/,
    );
    const silent = fakeDocker("exit 0");
    expect(() => run(silent)).toThrow(
      'the narrator zoey made no file for "two walls."',
    );
    expect(readdirSync(broken.speech)).toEqual([]);
    expect(readdirSync(silent.speech)).toEqual([]);
  });

  test("a line that ffmpeg breaks off leaves nothing in the speech cache", () => {
    const box = fakeDocker(`echo raw > $out/${key}.wav`);
    // Measures every file as a quiet line, and stops while it writes one.
    const bin = join(box.dir, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "ffmpeg"),
      `#!/usr/bin/env bash
for last in "$@"; do :; done
[ "$last" = - ] && { printf 'Summary:\\n  I: -30.0 LUFS\\n  Threshold' >&2; exit 0; }
echo half > "$last"; echo "$last" > ${box.dir}/part; exit 1
`,
    );
    chmodSync(join(bin, "ffmpeg"), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      expect(() => run(box)).toThrow("the level of a line failed");
    } finally {
      process.env.PATH = path;
    }
    // The half file was made, and not in the folder the container writes to.
    const part = readFileSync(join(box.dir, "part"), "utf8").trim();
    const args = readFileSync(join(box.dir, "args"), "utf8");
    const out = /^(.*):\/out$/m.exec(args)?.[1];
    expect(out).toStartWith(box.speech);
    expect(part).toStartWith(box.speech);
    expect(part).not.toStartWith(`${out}/`);
    expect(readdirSync(box.speech)).toEqual([]);
  });

  test("phonon.py is the script of the cached lines", () => {
    // The key has no hash of the script. If this fails: raise the Phonon `v`
    // in narrationKey when a line sounds different, then set both here.
    expect(
      new Bun.CryptoHasher("sha256")
        .update(readFileSync(join(import.meta.dir, "phonon/phonon.py")))
        .digest("hex"),
    ).toBe("801d47445d4fc836502cd2c2adaef618edcc698b3bacd57074c55c80b47b109d");
    expect(narrationKey({ text: "but it's bro's move." }, "zoey")).toBe(
      "ee13a0614f44eaf880f6ac73290f7026",
    );
  });

  test("weights that are not the pinned ones never speak", async () => {
    const box = fakeDocker("exit 0");
    const weights = join(box.dir, "weights");
    mkdirSync(weights);
    const speak = async () => {
      try {
        await makeSpeech(
          { narration: lines, narrator: "zoey" },
          { dir: box.speech, docker: box.docker, phononDir: weights },
        );
        return null;
      } catch (err) {
        return (err as Error).message;
      }
    };
    expect(await speak()).toContain("is missing");
    writeFileSync(join(weights, "LICENSE"), "another model");
    expect(await speak()).toContain("has sha256");
    expect(readdirSync(box.dir)).not.toContain("args");
  });
});

describe("the takes of a narrator that no tool of ours speaks", () => {
  const line = { text: "two walls." };
  const take = (dir: string, volume: string) => {
    const file = join(dir, `take${volume}.wav`);
    Bun.spawnSync([
      ...["ffmpeg", "-v", "error", "-f", "lavfi", "-i"],
      `sine=f=300:r=24000:d=1.5,volume=${volume}`,
      file,
    ]);
    return file;
  };

  test("a missing take stops the list with its words and its file, and no other voice speaks", async () => {
    const dir = TEST_TMP.dir("takes-");
    const edl = { narrator: "sulafat", narration: [line] };
    const key = narrationKey(line, "sulafat");
    const said = await makeSpeech(edl, {
      dir,
      docker: "/no",
      python: "/no",
    }).then(
      () => "",
      (err: Error) => err.message,
    );
    expect(said).toContain(
      `no take of a line by sulafat: "two walls." (${dir}/${key}.wav)`,
    );
    expect(readdirSync(dir)).toEqual([]);
  });

  test("a take gets the one level and its key, and an older take stays, also beside its replacement", async () => {
    const dir = TEST_TMP.dir("takes-");
    const speech = join(dir, "speech");
    const own = { narrator: "sulafat", text: line.text, dir: speech };
    const to = takeLine(take(dir, "-20dB"), own);
    const files = await makeSpeech(
      { narrator: "sulafat", narration: [line] },
      { dir: speech },
    );
    expect(Object.values(files)).toEqual([to]);
    expect(readdirSync(speech)).toHaveLength(1);
    expect(Math.abs(lufsOf(to) - NARRATION_LINE_LUFS)).toBeLessThanOrEqual(0.2);
    const older = readFileSync(to);
    const again = take(dir, "-10dB");
    expect(() => takeLine(again, own)).toThrow("--replace");
    const broken = join(dir, "broken.wav");
    writeFileSync(broken, "no sound");
    expect(() => takeLine(broken, { ...own, replace: true })).toThrow();
    expect(readdirSync(speech)).toHaveLength(1);
    expect(readFileSync(to).equals(older)).toBe(true);
    expect(takeLine(again, { ...own, replace: true })).toBe(to);
    const [now, old, ...more] = readdirSync(speech).sort();
    expect([join(speech, now), more]).toEqual([to, []]);
    expect(old).toStartWith(`${now}.old-`);
    expect(readFileSync(join(speech, old)).equals(older)).toBe(true);
  });

  test("only such a narrator's lines come as takes", () => {
    expect(() =>
      takeLine("/x.wav", { narrator: "zoey", text: line.text }),
    ).toThrow("only the lines of sulafat");
  });
});
