import { describe, expect, test } from "bun:test";
import {
  NARRATION_DUCK_LEAD,
  NARRATION_DUCK_RAMP,
  NARRATION_DUCK_TAIL,
  NARRATORS,
  NEW_NARRATOR,
  PHONON_VOICES,
  beatOf,
  innerPauses,
  narrationDucks,
  narrationFaults,
  narrationKey,
  narrationProblems,
  narratorOf,
  narrationRecord,
  phononJob,
  placeNarration,
  shortPause,
  ttsJob,
} from "./narration.mjs";
import { mixGraph } from "./mix-loudness.mjs";
import { validateEdl } from "./edl.mjs";

const isPly = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;

/*
  A composed video in brief, as the renderer gives it: the VS hit at 0.3 s,
  ply 0 lands at 4 s, ply 1 at 6 s with an explain hold to 9 s, plies 2-4
  at 0.4 s a move, ply 4 the last with its ending bar, then the puzzle's
  rewind and hold, 20 s in all.
*/
const frames = [
  { kind: "vs-transition", start: 0, seconds: 3.5 },
  { kind: "move", ply: 0, start: 3.5, seconds: 2 },
  { kind: "move", ply: 1, start: 5.5, seconds: 1 },
  { kind: "explain", ply: 1, start: 6.5, seconds: 2.5 },
  { kind: "move", ply: 2, start: 9, seconds: 0.4 },
  { kind: "move", ply: 3, start: 9.4, seconds: 0.4 },
  { kind: "move", ply: 4, start: 9.8, seconds: 0.6 },
  { kind: "ending", ply: 4, start: 10.4, seconds: 3.6 },
  { kind: "puzzle-rewind", ply: 4, start: 14, seconds: 1 },
  { kind: "puzzle-hold", ply: 1, start: 15, seconds: 5 },
];
const video = {
  frames,
  landings: [
    { ply: 0, at: 4 },
    { ply: 1, at: 6 },
    { ply: 2, at: 9.2 },
    { ply: 3, at: 9.6 },
    { ply: 4, at: 10 },
  ],
  vsHitAt: 0.3,
  videoSeconds: 20,
};

describe("narrationKey", () => {
  test("names a line by its words and speed, and nothing else", () => {
    const a = narrationKey({ text: "fourteen steps late." });
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(narrationKey({ text: "fourteen steps late.", speed: 1 })).toBe(a);
    expect(
      narrationKey({ text: "fourteen steps late.", speed: 1.15 }),
    ).not.toBe(a);
    expect(narrationKey({ text: "fourteen steps late!" })).not.toBe(a);
  });

  test("a line of af_heart keeps the key it had before there were narrators", () => {
    // Its file in the speech cache, from the code before `narrator` (5nhNuoZs, line 1).
    expect(
      narrationKey({
        text: "bro is blue. his cat hunts the red mouse. first catch wins.",
      }),
    ).toBe("a35cdc3a23604476bd3fcb9206ea6d7e");
  });

  test("each narrator has a key of its own for a line", () => {
    const text = "they both build walls.";
    const keys = [undefined, ...NARRATORS].map((n) =>
      narrationKey({ text }, n),
    );
    expect(NARRATORS).toContain(NEW_NARRATOR);
    expect(new Set(keys).size).toBe(NARRATORS.length + 1);
  });

  test("a line of sulafat keeps its key: her takes cannot be made again", () => {
    // If this fails, every take in the speech cache is lost to the lists.
    expect(narrationKey({ text: "but it's bro's move." }, "sulafat")).toBe(
      "f20bbf986e721c3cf0255a2e00703c2b",
    );
    expect(narratorOf("sulafat")).toMatchObject({
      model: "gemini-3.8-flash-tts",
      voice: "sulafat",
    });
  });

  test("phononJob names the voice's file and asks once for a line said twice", () => {
    const job = phononJob([{ text: "gg." }, { text: "gg." }], "zoey");
    expect(job.voice).toBe(PHONON_VOICES.zoey.file);
    expect(job.lines).toEqual([
      { key: narrationKey({ text: "gg." }, "zoey"), text: "gg." },
    ]);
  });

  test("ttsJob asks once for a line said twice", () => {
    const job = ttsJob([
      { ply: 1, text: "gg." },
      { ply: 3, text: "gg." },
      { ply: 2, text: "gg.", speed: 1.2 },
    ]);
    expect(job.voice).toBe("af_heart");
    expect(job.lines.map((l) => [l.text, l.speed])).toEqual([
      ["gg.", 1],
      ["gg.", 1.2],
    ]);
  });
});

describe("narrationProblems", () => {
  test("absent is no narration, and a good list has no problem", () => {
    expect(narrationProblems(undefined, isPly)).toEqual([]);
    expect(
      narrationProblems(
        [
          { ply: "vs", text: "the bot's cat has one job." },
          { ply: 12, until: 28, text: "now bro hunts.", offset: 0.3 },
          { ply: "puzzle", text: "can you find it?", speed: 1.1 },
        ],
        isPly,
      ),
    ).toEqual([]);
  });

  test("names each bad field", () => {
    const problems = narrationProblems(
      [
        { ply: "gg", text: "x" },
        { ply: 3, text: "" },
        { ply: "puzzle", text: "x", until: 4 },
        { ply: 5, text: "x", until: 4 },
        { ply: 5, text: "x", offset: 9 },
        { ply: 5, text: "x", speed: 2 },
        { ply: 5, text: "x", voice: "am_michael" },
        { ply: 5, text: "x", pawn: "green mouse" },
      ],
      isPly,
    );
    expect(problems).toEqual([
      "narration has 8 lines; at most 7 (SCRIPT.md item 7: 5-7)",
      'narration[0].ply must be a 0-based ply, "vs" or "puzzle"',
      "narration[1].text must be one line of 1 to 100 characters",
      'narration[2].until must be a ply at or after the line\'s ply (a line on a ply or on "vs")',
      'narration[3].until must be a ply at or after the line\'s ply (a line on a ply or on "vs")',
      "narration[4].offset must be seconds from -1 to 5",
      "narration[5].speed must be from 0.8 to 1.4",
      'narration[6]: unknown field "voice"',
      'narration[7].pawn must be a seat and a piece, as "red mouse" or "blue cat"',
    ]);
    expect(narrationProblems([], isPly)).toEqual([
      "narration must be a list of 1 or more lines, or absent",
    ]);
  });

  test("a narrator is one of the voices, speaks lines, and has no speed", () => {
    const lines = [{ ply: 3, text: "one step away." }];
    expect(narrationProblems(lines, isPly, "juniper")).toEqual([]);
    expect(narrationProblems(lines, isPly, "everly")).toEqual([
      'narrator "everly" must be one of sulafat, zoey, juniper, harper, delia, marlowe, brooklyn, hadley, or absent for af_heart',
    ]);
    expect(narrationProblems(lines, isPly, "toString")).toHaveLength(1);
    expect(narrationProblems(undefined, isPly, "zoey")).toEqual([
      "a narrator needs narration lines",
    ]);
    expect(
      narrationProblems([{ ...lines[0], speed: 1.1 }], isPly, "zoey"),
    ).toEqual([
      'narration[0].speed: the narrator "zoey" has no speed control; leave speed out',
    ]);
  });

  test("validateEdl keeps the narration, and refuses a puzzle line with no puzzle", () => {
    const list = {
      version: 1,
      gameId: "eeFSMEmL",
      caption: "the bot was 97% winning 💀",
      ending: "replay",
      narration: [
        { ply: 3, text: "one step away.", speed: 1.15 },
        { ply: 4, text: "bro's mouse runs.", pawn: "blue mouse" },
      ],
    };
    const ok = validateEdl(list);
    expect(ok.edl?.narration).toEqual([
      { ply: 3, text: "one step away.", speed: 1.15 },
      { ply: 4, text: "bro's mouse runs.", pawn: "blue mouse" },
    ]);
    // The normalized copy passes again unchanged (the app writes it).
    expect(validateEdl(JSON.parse(JSON.stringify(ok.edl))).edl).toEqual(ok.edl);
    expect(ok.edl && "narrator" in ok.edl).toBe(false);
    const named = {
      ...list,
      narration: [list.narration[1]],
      narrator: "zoey",
    };
    const voiced = validateEdl(named);
    expect(voiced.edl?.narrator).toBe("zoey");
    expect(validateEdl({ ...named, narrator: "bob" }).ok).toBe(false);
    const without = validateEdl({ ...list, narration: undefined });
    expect(without.edl && "narration" in without.edl).toBe(false);
    expect(
      validateEdl({ ...list, narration: [{ ply: "puzzle", text: "x" }] })
        .errors,
    ).toContain('a narration line on "puzzle" needs a puzzle ending');
  });
});

describe("beatOf", () => {
  test("vs: the VS hit to the first move", () => {
    expect(beatOf({ ply: "vs" }, video)).toEqual({ start: 0.3, end: 3.5 });
  });

  test("a ply: its landing to the next ply's first image, holds included", () => {
    expect(beatOf({ ply: 1 }, video)).toEqual({ start: 6, end: 9 });
  });

  test("vs with until: the quiet first moves too", () => {
    expect(beatOf({ ply: "vs", until: 0 }, video)).toEqual({
      start: 0.3,
      end: 5.5,
    });
  });

  test("until: a run of moves", () => {
    expect(beatOf({ ply: 2, until: 3 }, video)).toEqual({
      start: 9.2,
      end: 9.8,
    });
  });

  test("the last ply keeps its ending bar, up to the puzzle's rewind", () => {
    expect(beatOf({ ply: 4 }, video)).toEqual({ start: 10, end: 14 });
  });

  test("puzzle: its hold", () => {
    expect(beatOf({ ply: "puzzle" }, video)).toEqual({ start: 15, end: 20 });
  });

  test("null for a beat the video does not play", () => {
    expect(beatOf({ ply: 7 }, video)).toBeNull();
    expect(beatOf({ ply: "vs" }, { ...video, vsHitAt: null })).toBeNull();
    expect(
      beatOf(
        { ply: "puzzle" },
        { ...video, frames: frames.filter((f) => f.kind !== "puzzle-hold") },
      ),
    ).toBeNull();
  });
});

describe("the pause at a full stop inside a line (vet of v-2026-12-25-1)", () => {
  /** A 24 kHz speech file: [seconds, loud?] pieces. */
  const wav = (pieces: [number, boolean][]) => {
    const samples = pieces.flatMap(([seconds, loud]) =>
      Array.from({ length: Math.round(seconds * 24000) }, (_, i) =>
        loud ? Math.round(8000 * Math.sin(i / 10)) : 0,
      ),
    );
    const b = Buffer.alloc(44 + 2 * samples.length);
    b.write("RIFF", 0, "latin1");
    b.write("WAVEfmt ", 8, "latin1");
    b.writeUInt32LE(24000, 24);
    b.write("data", 36, "latin1");
    b.writeUInt32LE(2 * samples.length, 40);
    samples.forEach((v, i) => b.writeInt16LE(v, 44 + 2 * i));
    return b;
  };
  const line = "the bot builds a staircase. bro's cat just walks down it.";

  test("an extra syllable splits the pause: too short", () => {
    const pauses = innerPauses(
      wav([
        [0.4, false],
        [1.4, true],
        [0.08, false],
        [0.14, true],
        [0.1, false],
        [1.2, true],
        [0.4, false],
      ]),
    );
    expect(pauses.map((p) => Number(p.toFixed(2)))).toEqual([0.1, 0.08]);
    expect(shortPause(line, pauses)).toBeCloseTo(0.1, 9);
  });

  test("a clear pause, or no full stop inside the line, is no fault", () => {
    const pauses = innerPauses(
      wav([
        [1.4, true],
        [0.3, false],
        [1.2, true],
      ]),
    );
    expect(shortPause(line, pauses)).toBeNull();
    expect(shortPause("one long line, with a comma.", [])).toBeNull();
  });

  test("each full stop needs its own pause", () => {
    const three = "bro is blue. his cat hunts. first catch wins.";
    expect(shortPause(three, [0.4, 0.3])).toBeNull();
    expect(shortPause(three, [0.4, 0.06])).toBe(0.06);
    expect(shortPause(three, [0.4])).toBe(0);
  });
});

describe("placeNarration and narrationFaults", () => {
  const lines = [
    { ply: "vs" as const, text: "one job.", offset: 0.2 },
    { ply: 1, text: "two walls." },
    { ply: "puzzle" as const, text: "can you find it?" },
  ];
  const seconds: Record<string, number> = {
    [narrationKey(lines[0])]: 2,
    [narrationKey(lines[1])]: 1.5,
    [narrationKey(lines[2])]: 2.5,
  };
  interface Line {
    ply: number | "vs" | "puzzle";
    text: string;
    offset?: number;
  }
  const place = (
    ls: Line[] = lines,
    of = (k: string): number | null => seconds[k] ?? null,
  ) => placeNarration(ls, (l) => beatOf(l, video), of);
  const lintPly = (l: { ply: number | string }) =>
    typeof l.ply === "number" ? l.ply : null;

  test("each line starts at its beat plus its offset, for its file's length", () => {
    expect(
      place().map((l) => [l.index, l.start, Number(l.end.toFixed(2))]),
    ).toEqual([
      [0, 0.5, 2.5],
      [1, 6, 7.5],
      [2, 15, 17.5],
    ]);
  });

  test("a clean list has no fault", () => {
    expect(
      narrationFaults({
        placed: place(),
        voices: [{ name: "win-1", start: 7.6, end: 8.4 }],
        endsAt: 19.7,
        lintPly,
      }),
    ).toEqual([]);
  });

  test("a line over a voice stops (C103)", () => {
    const faults = narrationFaults({
      placed: place(),
      voices: [{ name: "win-1", start: 7, end: 8.4 }],
      endsAt: 19.7,
      lintPly,
    });
    expect(faults.map((f) => [f.kind, f.ply])).toEqual([
      ["narration-voice", 1],
    ]);
    expect(faults[0].message).toContain("plays over win-1 (7.00-8.40 s)");
  });

  test("past its beat, into the last fade, two at once, no file", () => {
    const long = [
      { ply: 1, text: "two walls.", offset: 2 },
      { ply: 1, text: "now eleven.", offset: 2.5 },
      { ply: "puzzle" as const, text: "can you find it?", offset: 3.5 },
    ];
    const of = (k: string) =>
      k === narrationKey(long[1])
        ? null
        : k === narrationKey(long[0])
          ? 1.5
          : 2;
    const faults = narrationFaults({
      placed: place(long, of),
      voices: [],
      endsAt: 19.7,
      lintPly,
    });
    expect(faults.map((f) => f.kind)).toEqual([
      "narration-beat",
      "narration-missing",
      "narration-beat",
      "narration-end",
    ]);
  });

  test("a preview cuts a line at its end, with no beat or end fault", () => {
    // A 0..1 preview: the video ends at 6.3 s, in the VS line's beat.
    const short = { ...video, videoSeconds: 6.3 };
    const vs = [{ ply: "vs" as const, text: "one job.", until: 1 }];
    const placed = placeNarration(
      vs,
      (l) => beatOf(l, { ...short, frames: frames.slice(0, 3) }),
      () => 6.5,
    );
    const args = { placed, voices: [], endsAt: 6, lintPly };
    expect(
      narrationFaults({ ...args, preview: true }).map((f) => f.kind),
    ).toEqual([]);
    expect(narrationFaults(args).map((f) => f.kind)).toEqual([
      "narration-beat",
      "narration-end",
    ]);
    // A voice under the line still stops a preview.
    expect(
      narrationFaults({
        ...args,
        voices: [{ name: "phew-1", start: 2, end: 2.7 }],
        preview: true,
      }).map((f) => f.kind),
    ).toEqual(["narration-voice"]);
  });

  test("two lines at once", () => {
    const two = [
      { ply: 1, text: "two walls." },
      { ply: 1, text: "now eleven.", offset: 1 },
    ];
    const faults = narrationFaults({
      placed: place(two, () => 1.5),
      voices: [],
      endsAt: 19.7,
      lintPly,
    });
    expect(faults.map((f) => [f.kind, f.ply])).toEqual([
      ["narration-overlap", 1],
    ]);
    expect(faults[0].message).toBe(
      "narration lines 1 and 2 play at once (6.00-7.50 s and 7.00-8.50 s)",
    );
  });
});

describe("narrationDucks and narrationRecord", () => {
  test("the duck spans add the lead, tail and ramps, and join when they touch", () => {
    const pad = NARRATION_DUCK_LEAD + NARRATION_DUCK_RAMP;
    const tail = NARRATION_DUCK_TAIL + NARRATION_DUCK_RAMP;
    const spans = narrationDucks([
      { start: 6, end: 7 },
      { start: 1, end: 2 },
      { start: 7.2, end: 8 },
    ]);
    expect(spans.map(([a, b]) => [a.toFixed(2), b.toFixed(2)])).toEqual([
      [(1 - pad).toFixed(2), (2 + tail).toFixed(2)],
      [(6 - pad).toFixed(2), (8 + tail).toFixed(2)],
    ]);
  });

  test("the record the posters read: null with no line", () => {
    expect(narrationRecord([])).toBeNull();
    const placed = placeNarration(
      [{ ply: 1, text: "two walls." }],
      (l) => beatOf(l, video),
      () => 1.234,
    );
    expect(narrationRecord(placed)).toEqual({
      model: "Kokoro-82M",
      license: "Apache-2.0",
      voice: "af_heart",
      lines: [{ ply: 1, text: "two walls.", start: 6, end: 7.23 }],
    });
    // A narrator's record names its model and voice, for the AI labels.
    expect(narrationRecord(placed, "zoey")).toMatchObject({
      model: "Phonon 31M",
      license: "Apache-2.0",
      voice: "zoey",
    });
  });
});

describe("mixGraph with narration", () => {
  const cues = [{ file: "/a/pawn.wav", gain: 0.5, at: 2, rate: 1, meme: null }];

  test("no line: the same graph as without narration", () => {
    expect(
      mixGraph({
        cues,
        totalSeconds: 10,
        music: [],
        narration: { lines: [], duck: [], db: -14, ramp: 0.1 },
      }),
    ).toEqual(mixGraph({ cues, totalSeconds: 10, music: [] }));
  });

  test("the lines go over the bed, which ducks under them", () => {
    const { inputs, chains } = mixGraph({
      cues,
      totalSeconds: 10,
      music: [],
      narration: {
        lines: [
          { file: "/n/a.wav", gain: 0.6, at: 1.5, rate: 1, meme: null },
          { file: "/n/b.wav", gain: 0.6, at: 6, rate: 1, meme: null },
        ],
        duck: [
          [1.28, 3.25],
          [5.78, 7.5],
        ],
        db: -14,
        ramp: 0.1,
      },
    });
    expect(inputs).toEqual([
      "-i",
      "/a/pawn.wav",
      "-i",
      "/n/a.wav",
      "-i",
      "/n/b.wav",
    ]);
    expect(chains[1]).toBe(
      "[a0]amix=inputs=1:normalize=0:dropout_transition=0,apad,atrim=0:10.000[bed]",
    );
    expect(chains[2]).toStartWith("[bed]volume='(1-0.8005*");
    expect(chains[2]).toEndWith("':eval=frame[ducked]");
    expect(chains.slice(3, 5)).toEqual([
      "[1:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,adelay=1500:all=1,volume=0.6[n0]",
      "[2:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,adelay=6000:all=1,volume=0.6[n1]",
    ]);
    expect(chains[5]).toBe(
      "[ducked][n0][n1]amix=inputs=3:normalize=0:dropout_transition=0,atrim=0:10.000[mix]",
    );
  });
});
