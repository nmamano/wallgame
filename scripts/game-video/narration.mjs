/**
 * The AI narrator of a daily video (C103; Nil, 2026-12-18, ask 2cff0f2e:
 * "Voice A (the female one) on new videos. one comment: "emotional damage"
 * effect overlaps the narration, which is a bit crowded. try to avoid
 * that").
 *
 * The edit list's `narration` holds the script's lines (the director's
 * SCRIPT.md item 7: 4-6 short lines, line 1 on the VS card). Each line is
 * spoken by Kokoro-82M with the stock voice af_heart (Apache-2.0; the model
 * and how it was checked: narration/README.md). The speech is made on the
 * office box (narration/narrate.mjs, which runs narration/tts.py), before
 * the job goes to the 4090: the 4090 runs no Python and keeps no model. A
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
 * Each line's speech is cut to its span (the first and last 20 ms over
 * -40 dBFS RMS), then set to this RMS, with its peak at NARRATION_PEAK_DBFS
 * at most (the line is turned down, not clipped): the level of the samples
 * Nil approved.
 */
export const NARRATION_SPEECH_RMS_DBFS = -16;
export const NARRATION_PEAK_DBFS = -2;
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
/** SCRIPT.md item 7 asks 4-6 lines; a list holds at most this many. */
export const NARRATION_MAX_LINES = 6;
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
 * level and the line's words and speed.
 * @param {{ text: string, speed?: number }} line
 */
export const narrationKey = ({ text, speed = 1 }) =>
  createHash("sha256")
    .update(
      JSON.stringify({
        v: 1,
        files: NARRATION_MODEL.files,
        voice: NARRATION_VOICE,
        lang: NARRATION_LANG,
        rms: NARRATION_SPEECH_RMS_DBFS,
        peak: NARRATION_PEAK_DBFS,
        speed,
        text,
      }),
    )
    .digest("hex")
    .slice(0, 32);

/** What tts.py gets for a list of lines: one entry per distinct key. */
export const ttsJob = (lines) => {
  /** @type {Map<string, { key: string, text: string, speed: number }>} */
  const seen = new Map();
  for (const line of lines) {
    const key = narrationKey(line);
    if (!seen.has(key)) {
      seen.set(key, { key, text: line.text, speed: line.speed ?? 1 });
    }
  }
  return {
    voice: NARRATION_VOICE,
    lang: NARRATION_LANG,
    rms: NARRATION_SPEECH_RMS_DBFS,
    peak: NARRATION_PEAK_DBFS,
    lines: [...seen.values()],
  };
};

/**
 * The problems of an edit list's `narration` (edl.mjs validateEdl), one
 * line each: absent is no narration; otherwise 1 to NARRATION_MAX_LINES
 * lines, each { ply, text, until?, offset?, speed?, pawn? }. `pawn` ("red
 * mouse": a seat and a piece) is the pawn the line names: while the line
 * plays, a ring in that seat's colour marks it (Nil, 2026-12-21, C106: "when
 * the narration talks about a given pawn, like "bro's mouse" it would be
 * good if the video highlighted it").
 * @param {unknown} raw
 * @param {(x: unknown) => boolean} isPly
 */
export const narrationProblems = (raw, isPly) => {
  /** @type {string[]} */
  const out = [];
  if (raw === undefined) return out;
  if (!Array.isArray(raw) || raw.length === 0) {
    return ["narration must be a list of 1 or more lines, or absent"];
  }
  if (raw.length > NARRATION_MAX_LINES) {
    out.push(
      `narration has ${raw.length} lines; at most ${NARRATION_MAX_LINES} (SCRIPT.md item 7: 4-6)`,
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
      if (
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
 */
export const placeNarration = (lines, beat, secondsOf) =>
  lines.flatMap((line, index) => {
    const b = beat(line);
    if (!b) return [];
    const key = narrationKey(line);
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
 */
export const narrationRecord = (placed) =>
  placed.length === 0
    ? null
    : {
        model: NARRATION_MODEL.name,
        license: NARRATION_MODEL.license,
        voice: NARRATION_VOICE,
        lines: placed.map((l) => ({
          ply: l.ply,
          text: l.text,
          start: Number(l.start.toFixed(2)),
          end: Number(l.end.toFixed(2)),
        })),
      };
