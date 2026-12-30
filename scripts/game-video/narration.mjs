/**
 * The AI narrator of a daily video (C103; Nil, 2026-12-18, ask 2cff0f2e:
 * "Voice A (the female one) on new videos. one comment: "emotional damage"
 * effect overlaps the narration, which is a bit crowded. try to avoid
 * that").
 *
 * The edit list's `narration` holds the script's lines (the director's
 * SCRIPT.md item 7: 5-7 short lines, lines 1 and 2 the rules: C111), and its
 * `narrator` the one voice that speaks them all: a stock voice of Phonon
 * 31M (PHONON_VOICES; Nil, 2026-12-22, ask 037b1f53: "agree with D ... you
 * can try different ones for variety on the videos"), or with no
 * `narrator` af_heart, a stock voice of Kokoro-82M. Both are Apache-2.0
 * (the models and how they were checked: narration/README.md). The speech
 * is made on the office box (narration/narrate.mjs), before the job goes
 * to the 4090: the 4090 runs no Python and keeps no model. A
 * line's WAV file is named by narrationKey, a hash of everything that
 * makes its sound, so the renderer finds exactly the speech of its line,
 * and the same line is never made twice.
 *
 * This file is the renderer's half, with no I/O: where each line plays
 * (placeNarration), what stops a list (narrationFaults), and the spans
 * where the rest of the mix makes way for the voice (narrationDucks).
 */
import { createHash } from "node:crypto";
import { parsePawn } from "./overlays.mjs";

/** The model files, by sha256 (as downloaded and checked on 2026-12-17). */
export const NARRATION_MODEL = {
  name: "Kokoro-82M",
  license: "Apache-2.0",
  files: {
    "kokoro-v1.0.onnx":
      "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    "voices-v1.0.bin":
      "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
  },
};
/** Voice A of the samples (C103), the model card's grade A voice. */
export const NARRATION_VOICE = "af_heart";
export const NARRATION_LANG = "en-us";
/**
 * Phonon 31M (Gradium), the other narrators' model: its image
 * (narration/phonon/Dockerfile) and its files in narrate.mjs PHONON_DIR,
 * by sha256 (as downloaded on 2026-12-22 by narration/fetch-phonon.mjs,
 * which has their revisions).
 */
export const PHONON_MODEL = {
  name: "Phonon 31M",
  license: "Apache-2.0",
  image: "wallgame-narrator:2",
  files: {
    LICENSE: "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4",
    "chat_template.jinja":
      "7dbe65d426b02c082cdbb61e7db1d58a7a1f6152328dc929d971e3ce3ad932cc",
    "config.json":
      "b5d0f88353638370d94035b7d73d7d6577c0554d78f8d7ecfd40490aae39ae85",
    "generation_config.json":
      "ffb086e8f531b10a43bfd17a56069f90b649171a55aae98b5e9a28c8411cffc0",
    "model.safetensors":
      "8a04cf833cfe69b67c2ec968b2d31244655b9accc84ade9c0ebcc176f2074607",
    // With the codec's folder set to the mounted one (fetch-phonon.mjs).
    "processor_config.json":
      "6c4cff739b6ff7b5624b181e586782af52f582fa896ea2fa12fcd525d9590415",
    "tokenizer.5.0.0.json":
      "28161547feed30fa70e9ce6da0b791835db9c9720683d87f17e0327f01687cc5",
    "tokenizer.json":
      "691a00068fa7b989f2f3e5ae5daa2d1a5bb319f2d5360deafcfb19a8bb6e7936",
    "tokenizer.model":
      "82e4572006d64d483317074c22c368e87779640b6f3a9dcd07b7caae32b030ce",
    "tokenizer_config.json":
      "17d12cf8dee2891506648bb1d5657e26fb165263686d0e2ef311513488d6446f",
    "mimi/config.json":
      "b5d77c8b310363d12a198e951cc17f94f6c8247f9b057386477d036acf2d84dd",
    "mimi/model.safetensors":
      "1a31d01ce2b87704baf3333a22432e449f9be61e497f8b5e107a5d9407994bdb",
  },
};
/**
 * The narrators a list may name, in the order the videos take them (Wall
 * Game Director, 2026-12-22), each a stock voice of Phonon: its file in
 * the weights' voices/ and its sha256. Not Everly: the Director's speech
 * check heard noise after her first line.
 */
export const PHONON_VOICES = {
  zoey: {
    file: "voices/NbpkqMVS3CJeq2j8.safetensors",
    sha256: "97c7f8c253413574406ab80dd23f49c3ebb2517163b00a9bf86b9c4cf43e7e23",
  },
  juniper: {
    file: "voices/NIWIOv5vTi5eRMj8.safetensors",
    sha256: "444378eb06b7c492b86e8fc7d13e4db1a3c0cf3e68891a960bf6f0a41a13ef35",
  },
  harper: {
    file: "voices/4SZHfMpw-p46Ywgs.safetensors",
    sha256: "6b3da6e2d796a20c51af892c482bd6509fb88267a221aff83c870843dee2a123",
  },
  delia: {
    file: "voices/nGzMHMPAWGaJFHOo.safetensors",
    sha256: "a0c3dcb91b2247eca56536be9ae8e8becc1c807b1136c5fe101552d6a155b24a",
  },
  marlowe: {
    file: "voices/Bla6SbVMczYnOhfK.safetensors",
    sha256: "f739e8c4c76ee7f92e7c94a82002748c8cd22e99582ac49f7b9b94cd63786e18",
  },
  brooklyn: {
    file: "voices/D6COLz20Hw7uh3UK.safetensors",
    sha256: "b7bf782fc1bc8b4f6200becee34d2b40f97a11bdcea0d0385e0880a3d70fda8f",
  },
  hadley: {
    file: "voices/bXwrkHhURL1VFJdG.safetensors",
    sha256: "a879938aa9a2df0a8220bdadef88137929f71e887bd91e7db205bd5fa11661d2",
  },
};
/**
 * Phonon draws each line at random from this seed, on this many threads:
 * the same line makes the same bytes. Both are the samples' (Nil's pick).
 */
export const PHONON_SEED = 7;
export const PHONON_THREADS = 3;
/**
 * The narrators whose lines come as finished takes: no tool of ours speaks
 * them (Nil, 2026-12-27: "i think sulafat is better but it keeps scoffing for
 * some reason lol. remove the scoffs, then keep it as the voice of the videos
 * going forward"). The Director makes each line with Google's Gemini TTS,
 * hears it, cuts it, and puts it into the speech cache (narrate.mjs
 * takeLine). `style`: the version of the words that ask for the way of
 * speaking; raise it when they change, so no video mixes two ways.
 */
export const TAKEN_VOICES = {
  sulafat: { model: "gemini-3.8-flash-tts", voice: "Sulafat", style: 1 },
};
/** The one narrator of every new list (Nil, 2026-12-27). */
export const NEW_NARRATOR = "sulafat";
/** Every voice a list may name in `narrator`. */
export const NARRATORS = [
  ...Object.keys(TAKEN_VOICES),
  ...Object.keys(PHONON_VOICES),
];
/** The voice of a list, with its model: what a video's record names. */
export const narratorOf = (narrator) =>
  narrator === undefined
    ? {
        model: NARRATION_MODEL.name,
        license: NARRATION_MODEL.license,
        voice: NARRATION_VOICE,
      }
    : Object.hasOwn(TAKEN_VOICES, narrator)
      ? {
          model: TAKEN_VOICES[narrator].model,
          license: "Google Gemini API terms",
          voice: narrator,
        }
      : {
          model: PHONON_MODEL.name,
          license: PHONON_MODEL.license,
          voice: narrator,
        };
/**
 * Each line's speech is cut to its span (the first and last 20 ms over
 * -40 dBFS RMS), then set to this RMS, with its peak at NARRATION_PEAK_DBFS
 * at most (the line is turned down, not clipped): the level of the samples
 * Nil approved.
 */
export const NARRATION_SPEECH_RMS_DBFS = -16;
export const NARRATION_PEAK_DBFS = -2;
/**
 * A Phonon line is set to this loudness instead (narrate.mjs), with a
 * limiter at NARRATION_PEAK_DBFS: at one RMS its lines came out up to 3.5
 * dB apart (Worker 1, 2026-12-22). It is the median of the af_heart lines
 * made until then, so NARRATION_GAIN_DB fits every narrator.
 */
export const NARRATION_LINE_LUFS = -18;
/**
 * The voice's gain in the mix, before the master. The cues are levelled to
 * meme-sounds.mjs MEME_TARGET_LUFS (-21) and the master then lifts the
 * whole mix to its feed level, so the voice is set against the cues, not
 * against the final track. Set 2026-12-18 on the 4090 test kit to match
 * the af_heart sample Nil approved (kMgQlvpa, the same five lines): over
 * each line the final track is 1.7 to 2.2 dB louder than over 20-30 s with
 * no line (the sample: 1.6 to 2.1 dB; -4 dB gave 6.7 to 8.1 dB).
 */
export const NARRATION_GAIN_DB = -9.5;
/**
 * Under each line the rest of the mix (the cues and the music) plays this
 * much lower, from NARRATION_DUCK_LEAD before the speech to
 * NARRATION_DUCK_TAIL after it, with NARRATION_DUCK_RAMP ramps outside
 * that span: the samples' mix.
 */
export const NARRATION_DUCK_DB = -14;
export const NARRATION_DUCK_LEAD = 0.12;
export const NARRATION_DUCK_TAIL = 0.15;
export const NARRATION_DUCK_RAMP = 0.1;
/**
 * SCRIPT.md item 7 asks 5-7 lines, the two rule lines among them (C111, Nil:
 * "I'd keep that on every video"); a list holds at most this many.
 */
export const NARRATION_MAX_LINES = 7;
export const NARRATION_TEXT_CHARS = 100;
export const NARRATION_SPEED = { min: 0.8, max: 1.4 };
/** How far a line may start from its beat's start, in seconds. */
export const NARRATION_OFFSET = { min: -1, max: 5 };
/**
 * A line's `ply` is a 0-based ply (its beat starts as that move lands), or
 * one of these: "vs" (from the VS hit to the first move) and "puzzle" (the
 * puzzle's hold).
 */
export const NARRATION_ANCHORS = ["vs", "puzzle"];
/** The frames that end the last ply's beat: what comes after the game. */
const AFTER_GAME_KINDS = ["puzzle-rewind", "end-card", "loop"];

/**
 * The name of a line's WAV file: a hash of the model files, the voice, the
 * level and the line's words and speed. The code that speaks and levels a
 * line (tts.py; phonon.py, narrate.mjs levelLine) is not in it: a change
 * there that changes the sound raises that voice's `v`, or the lines made
 * before stay in use.
 * @param {{ text: string, speed?: number }} line
 * @param {string} [narrator] the list's (NARRATORS), none for af_heart
 */
export const narrationKey = ({ text, speed = 1 }, narrator) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        narrator === undefined
          ? {
              v: 1,
              files: NARRATION_MODEL.files,
              voice: NARRATION_VOICE,
              lang: NARRATION_LANG,
              rms: NARRATION_SPEECH_RMS_DBFS,
              peak: NARRATION_PEAK_DBFS,
              speed,
              text,
            }
          : Object.hasOwn(TAKEN_VOICES, narrator)
            ? {
                v: 1,
                ...TAKEN_VOICES[narrator],
                lufs: NARRATION_LINE_LUFS,
                peak: NARRATION_PEAK_DBFS,
                text,
              }
            : {
                v: 1,
                image: PHONON_MODEL.image,
                files: PHONON_MODEL.files,
                voice: PHONON_VOICES[narrator].sha256,
                seed: PHONON_SEED,
                threads: PHONON_THREADS,
                lufs: NARRATION_LINE_LUFS,
                peak: NARRATION_PEAK_DBFS,
                text,
              },
      ),
    )
    .digest("hex")
    .slice(0, 32);

/**
 * Each distinct line once, by its key.
 * @param {{ text: string, speed?: number }[]} lines
 * @param {string} [narrator]
 * @returns {{ key: string, text: string, speed: number }[]}
 */
const distinctLines = (lines, narrator) => [
  ...new Map(
    lines.map((line) => {
      const key = narrationKey(line, narrator);
      return [key, { key, text: line.text, speed: line.speed ?? 1 }];
    }),
  ).values(),
];

/** What phonon.py gets for a list of lines: one entry per distinct key. */
export const phononJob = (lines, narrator) => ({
  voice: PHONON_VOICES[narrator].file,
  seed: PHONON_SEED,
  threads: PHONON_THREADS,
  // No speed: Phonon has none, and narrationProblems refuses it.
  lines: distinctLines(lines, narrator).map(({ key, text }) => ({ key, text })),
});

/** What tts.py gets for a list of lines: one entry per distinct key. */
export const ttsJob = (lines) => {
  return {
    voice: NARRATION_VOICE,
    lang: NARRATION_LANG,
    rms: NARRATION_SPEECH_RMS_DBFS,
    peak: NARRATION_PEAK_DBFS,
    lines: distinctLines(lines),
  };
};

/**
 * The problems of an edit list's `narration` (edl.mjs validateEdl), one
 * line each: absent is no narration; otherwise 1 to NARRATION_MAX_LINES
 * lines, each { ply, text, until?, offset?, speed?, pawn? }. `pawn` ("red
 * mouse": a seat and a piece) is the pawn the line names: while the line
 * plays, a ring in that seat's colour marks it (Nil, 2026-12-21, C106: "when
 * the narration talks about a given pawn, like "bro's mouse" it would be
 * good if the video highlighted it"). `narrator` is the list's voice.
 * @param {unknown} raw
 * @param {(x: unknown) => boolean} isPly
 * @param {unknown} [narrator]
 */
export const narrationProblems = (raw, isPly, narrator) => {
  /** @type {string[]} */
  const out = [];
  if (narrator !== undefined) {
    if (typeof narrator !== "string" || !NARRATORS.includes(narrator)) {
      out.push(
        `narrator ${JSON.stringify(narrator)} must be one of ${NARRATORS.join(", ")}, or absent for ${NARRATION_VOICE}`,
      );
    }
    if (raw === undefined) out.push("a narrator needs narration lines");
  }
  if (raw === undefined) return out;
  if (!Array.isArray(raw) || raw.length === 0) {
    return [...out, "narration must be a list of 1 or more lines, or absent"];
  }
  if (raw.length > NARRATION_MAX_LINES) {
    out.push(
      `narration has ${raw.length} lines; at most ${NARRATION_MAX_LINES} (SCRIPT.md item 7: 5-7)`,
    );
  }
  raw.forEach((line, i) => {
    const where = `narration[${i}]`;
    if (!line || typeof line !== "object" || Array.isArray(line)) {
      out.push(
        `${where} must be { ply, text, until?, offset?, speed?, pawn? }`,
      );
      return;
    }
    for (const key of Object.keys(line)) {
      if (!["ply", "text", "until", "offset", "speed", "pawn"].includes(key)) {
        out.push(`${where}: unknown field "${key}"`);
      }
    }
    if (!isPly(line.ply) && !NARRATION_ANCHORS.includes(line.ply)) {
      out.push(`${where}.ply must be a 0-based ply, "vs" or "puzzle"`);
    }
    if (
      typeof line.text !== "string" ||
      line.text.trim() === "" ||
      /[\r\n]/.test(line.text) ||
      line.text.length > NARRATION_TEXT_CHARS
    ) {
      out.push(
        `${where}.text must be one line of 1 to ${NARRATION_TEXT_CHARS} characters`,
      );
    }
    if (line.until !== undefined) {
      const from = line.ply === "vs" ? 0 : line.ply;
      if (!isPly(from) || !isPly(line.until) || line.until < from) {
        out.push(
          `${where}.until must be a ply at or after the line's ply (a line on a ply or on "vs")`,
        );
      }
    }
    if (line.offset !== undefined) {
      if (
        typeof line.offset !== "number" ||
        !Number.isFinite(line.offset) ||
        line.offset < NARRATION_OFFSET.min ||
        line.offset > NARRATION_OFFSET.max
      ) {
        out.push(
          `${where}.offset must be seconds from ${NARRATION_OFFSET.min} to ${NARRATION_OFFSET.max}`,
        );
      }
    }
    if (line.pawn !== undefined && parsePawn(line.pawn) === null) {
      out.push(
        `${where}.pawn must be a seat and a piece, as "red mouse" or "blue cat"`,
      );
    }
    if (line.speed !== undefined) {
      if (narrator !== undefined) {
        out.push(
          `${where}.speed: the narrator ${JSON.stringify(narrator)} has no speed control; leave speed out`,
        );
      } else if (
        typeof line.speed !== "number" ||
        !(
          line.speed >= NARRATION_SPEED.min && line.speed <= NARRATION_SPEED.max
        )
      ) {
        out.push(
          `${where}.speed must be from ${NARRATION_SPEED.min} to ${NARRATION_SPEED.max}`,
        );
      }
    }
  });
  return out;
};

/**
 * Each line's beat, in the video's seconds, from the composed video:
 *   "vs"      from the VS hit to the first move (with `until`, to the
 *             first image of a later ply: the quiet first moves);
 *   a ply     from that move's landing to the first image of a later ply
 *             than `until` (default: the line's ply), or of what comes
 *             after the game (the puzzle's rewind, the end card); the
 *             ending's bar is the last ply's;
 *   "puzzle"  the puzzle's hold.
 * Null when the video does not play it (a preview of other plies).
 * @param {{ ply: number | string, until?: number }} line
 * @param {{ frames: { kind: string, ply?: number, start: number, seconds: number }[],
 *           landings: { ply: number, at: number }[], vsHitAt: number | null,
 *           videoSeconds: number }} video
 * @returns {{ start: number, end: number } | null}
 */
export const beatOf = (line, { frames, landings, vsHitAt, videoSeconds }) => {
  if (line.ply === "vs") {
    if (vsHitAt === null) return null;
    const first = frames.find(
      (f) =>
        f.start >= vsHitAt - 1e-9 &&
        (line.until === undefined
          ? f.kind === "move"
          : (typeof f.ply === "number" && f.ply > line.until) ||
            AFTER_GAME_KINDS.includes(f.kind)),
    );
    return { start: vsHitAt, end: first ? first.start : videoSeconds };
  }
  if (line.ply === "puzzle") {
    const holds = frames.filter((f) => f.kind === "puzzle-hold");
    if (holds.length === 0) return null;
    const last = holds.at(-1);
    return { start: holds[0].start, end: last.start + last.seconds };
  }
  const land = landings.findLast((m) => m.ply === line.ply);
  if (land === undefined) return null;
  const until = line.until ?? line.ply;
  const next = frames.find(
    (f) =>
      f.start >= land.at - 1e-9 &&
      ((typeof f.ply === "number" && f.ply > until) ||
        AFTER_GAME_KINDS.includes(f.kind)),
  );
  return { start: land.at, end: next ? next.start : videoSeconds };
};

/**
 * Where each line plays: its speech starts at its beat's start plus its
 * `offset`, and lasts its file's length. A line whose beat the video does
 * not play is left out (`beat` null), so a preview plays only its own.
 * @template {{ ply: number | string, text: string, offset?: number }} L
 * @param {L[]} lines
 * @param {(line: L) => { start: number, end: number } | null} beat
 * @param {(key: string) => number | null} secondsOf null: no file
 * @param {string} [narrator] the list's voice
 */
export const placeNarration = (lines, beat, secondsOf, narrator) =>
  lines.flatMap((line, index) => {
    const b = beat(line);
    if (!b) return [];
    const key = narrationKey(line, narrator);
    const seconds = secondsOf(key);
    const start = b.start + (line.offset ?? 0);
    return [
      {
        index,
        ply: line.ply,
        text: line.text,
        key,
        start,
        end: start + (seconds ?? 0),
        beat: b,
        missing: seconds === null,
      },
    ];
  });

const overlaps = (a, b) => a.start < b.end - 1e-9 && b.start < a.end - 1e-9;
const s = (x) => x.toFixed(2);

/**
 * The faults of the placed lines (edl.mjs LINT_KINDS; each stops a render):
 *   narration-missing  the line's speech file is not there;
 *   narration-voice    the line plays while a voice plays (C103): a meme
 *                      sound with a human voice (meme-sounds.mjs
 *                      isNarrationClash: words, or a gasp, scream or cry)
 *                      or an overlay clip's own sound;
 *   narration-beat     the line runs past its beat, or starts before 0;
 *   narration-end      the line runs into the video's last fade;
 *   narration-overlap  two lines at once.
 * In a preview (`preview`, a --plies window), a line that runs past the
 * window's end is cut there, as every sound is: it gets no beat or end
 * fault, which only the whole video can show (4Q5C, 2026-12-19: a 0..3
 * draft stopped on the VS line).
 * @param {{ placed: ReturnType<typeof placeNarration>,
 *           voices: { name: string, start: number, end: number }[],
 *           endsAt: number, lintPly: (line: { ply: number | string }) => number | null,
 *           preview?: boolean }} p
 *   endsAt: the second the video's last fade starts.
 */
export const narrationFaults = ({
  placed,
  voices,
  endsAt,
  lintPly,
  preview = false,
}) => {
  /** @type {{ kind: string, ply: number | null, message: string, at: number }[]} */
  const out = [];
  const add = (kind, line, message, at = line.start) =>
    out.push({ kind, ply: lintPly(line), message, at });
  for (const line of placed) {
    const said = `narration line ${line.index + 1} ("${line.text}", ${s(line.start)}-${s(line.end)} s)`;
    if (line.missing) {
      add(
        "narration-missing",
        line,
        `${said} has no speech file (key ${line.key}): the office box makes it before the job (narration/narrate.mjs)`,
      );
      continue;
    }
    for (const v of voices) {
      if (overlaps(line, v)) {
        add(
          "narration-voice",
          line,
          `${said} plays over ${v.name} (${s(v.start)}-${s(v.end)} s), a sound with a voice: two voices at once (C103); move the line into a gap or drop it`,
        );
      }
    }
    const cut = preview && line.end > endsAt + 1e-9;
    if (line.start < 0) {
      add("narration-beat", line, `${said} starts before the video does`, 0);
    } else if (!cut && line.end > line.beat.end + 1e-9) {
      add(
        "narration-beat",
        line,
        `${said} runs past its beat (${s(line.beat.start)}-${s(line.beat.end)} s) by ${s(line.end - line.beat.end)} s; \`until\` lets a line on a ply or "vs" run over later moves`,
      );
    }
    if (!cut && line.end > endsAt + 1e-9) {
      add(
        "narration-end",
        line,
        `${said} runs into the video's last fade (from ${s(endsAt)} s)`,
      );
    }
  }
  const sorted = placed
    .filter((l) => !l.missing)
    .sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i += 1) {
    const [a, b] = [sorted[i - 1], sorted[i]];
    if (overlaps(a, b)) {
      add(
        "narration-overlap",
        b,
        `narration lines ${a.index + 1} and ${b.index + 1} play at once (${s(a.start)}-${s(a.end)} s and ${s(b.start)}-${s(b.end)} s)`,
      );
    }
  }
  return out;
};

/** A pause: no 20 ms step of it reaches this level. */
const PAUSE_FLOOR_DBFS = -45;
const PAUSE_STEP = 0.02;
/** The least pause that a full stop inside a line makes, in seconds. */
export const NARRATION_PAUSE_SECONDS = 0.2;

/** The samples of a speech file: 16-bit mono PCM, as narrate.mjs writes it. */
const samplesFrom = (wav) => wav.indexOf("data", 12, "latin1") + 8;
/** How long a speech file is, in seconds. */
export const speechSeconds = (wav) =>
  (wav.length - samplesFrom(wav)) / 2 / wav.readUInt32LE(24);

/**
 * The pauses inside a speech file, in seconds from its start, in order: not
 * the quiet before its first sound or after its last.
 * @param {Buffer} wav
 * @returns {{ start: number, end: number }[]}
 */
export const pauseSpans = (wav) => {
  const at = samplesFrom(wav);
  const step = Math.round(wav.readUInt32LE(24) * PAUSE_STEP);
  const quiet = [];
  for (let i = at; i + 2 * step <= wav.length; i += 2 * step) {
    let sum = 0;
    for (let j = 0; j < step; j += 1) {
      sum += (wav.readInt16LE(i + 2 * j) / 32768) ** 2;
    }
    quiet.push(sum / step < 10 ** (PAUSE_FLOOR_DBFS / 10));
  }
  const spans = [];
  let from = null;
  for (let k = quiet.indexOf(false); k <= quiet.lastIndexOf(false); k += 1) {
    if (quiet[k]) from ??= k;
    else if (from !== null) {
      spans.push({ start: from * PAUSE_STEP, end: k * PAUSE_STEP });
      from = null;
    }
  }
  return spans;
};

/**
 * How long the pauses inside a speech file are, in seconds, longest first.
 * @param {Buffer} wav
 * @returns {number[]}
 */
export const innerPauses = (wav) =>
  pauseSpans(wav)
    .map((p) => Number((p.end - p.start).toFixed(2)))
    .sort((a, b) => b - a);

/**
 * The pause that is too short for the full stops inside a line, or null: a
 * Phonon voice can say an extra syllable in it ("a staircase. dot. bro's
 * cat": the vet of v-2026-12-25-1, 2026-12-25, its longest pause 0.08 s).
 * Whisper on the whole line does not write that syllable. A good line can
 * run on with no pause too, so this only warns; and no warning does not
 * prove a line clean (VR1 239): a long pause at a comma hides a short one at
 * the full stop, and a syllable after a clear pause shows nothing. The vet
 * hears each pause.
 * @param {string} text
 * @param {number[]} pauses innerPauses of its speech file
 */
export const shortPause = (text, pauses) => {
  const stops = (text.match(/[.!?]+(?=\s+\S)/g) ?? []).length;
  if (stops === 0) return null;
  const least = pauses[stops - 1] ?? 0;
  return least < NARRATION_PAUSE_SECONDS - 1e-9 ? least : null;
};

/**
 * The spans where the rest of the mix plays NARRATION_DUCK_DB down, as
 * mix-loudness.mjs duckExpression takes them (its ramps are inside each
 * span): from the lead and a ramp before each line to its tail and a ramp
 * after it. Spans that touch are joined, so two near lines do not lift the
 * mix between them.
 * @param {{ start: number, end: number }[]} placed
 * @returns {[number, number][]}
 */
export const narrationDucks = (placed) => {
  const spans = placed
    .map((l) => [
      Math.max(0, l.start - NARRATION_DUCK_LEAD - NARRATION_DUCK_RAMP),
      l.end + NARRATION_DUCK_TAIL + NARRATION_DUCK_RAMP,
    ])
    .sort((a, b) => a[0] - b[0]);
  const joined = [];
  for (const span of spans) {
    const last = joined.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else joined.push(/** @type {[number, number]} */ ([...span]));
  }
  return joined;
};

/**
 * RESULT.narration and the item's render.narration (the posters read it to
 * set the platforms' AI flags): the model, the voice and each line as it
 * played. Null when the video has no narration.
 * @param {ReturnType<typeof placeNarration>} placed
 * @param {string} [narrator] the list's voice
 */
export const narrationRecord = (placed, narrator) =>
  placed.length === 0
    ? null
    : {
        ...narratorOf(narrator),
        lines: placed.map((l) => ({
          ply: l.ply,
          text: l.text,
          start: Number(l.start.toFixed(2)),
          end: Number(l.end.toFixed(2)),
        })),
      };
