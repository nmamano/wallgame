import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import {
  MASTER_AAC_BITRATE,
  MASTER_LUFS,
  OPENING_SILENCE_SECONDS,
  SILENCE_FILTER,
  SILENCE_SECONDS,
  parseSilences,
  silencesOverRules,
  masterFault,
  masterFilters,
  masterRetry,
  masterRetryLimit,
  MASTER_ENCODES,
  runMaster,
  measureMaster,
  DUCK_DB,
  duckExpression,
  memeLoudness,
  memeOverBed,
  memesUnder,
  mixGraph,
  soundSeconds,
  withDucks,
  cueEnd,
  cutBeforeLoud,
  mixIntegrated,
  parseMomentary,
} from "./mix-loudness.mjs";
import { testTmp } from "./test-tmp";

/** This file's temp dirs, removed after its tests (cb84d862). */
const TEST_TMP = testTmp();

const parts = (series: [number, number][]) => ({
  windows: series.map(([t, m]) => ({ t, m })),
  truePeakDbtp: -12,
  integratedLufs: -20,
});

describe("memeOverBed", () => {
  test("compares the meme's loudest window with the bed's window at the same t", () => {
    const meme = parts([
      [1.0, -40],
      [1.1, -21],
      [1.2, -25],
    ]);
    const bed = parts([
      [1.0, -20],
      [1.1, -31],
      [1.2, -20],
    ]);
    expect(memeOverBed({ key: "fuahhh-1", at: 0.8 }, meme, bed)).toEqual({
      key: "fuahhh-1",
      at: 0.8,
      loudestAt: 0.7,
      memeLufs: -21,
      bedLufs: -31,
      overLU: 10,
      truePeakDbtp: -12,
    });
  });

  test("a silent bed, or none, gives no overLU", () => {
    const meme = parts([[1.1, -21]]);
    const silent = parts([[1.1, -120.7]]);
    expect(memeOverBed({ key: "boom-1", at: 1 }, meme, silent).overLU).toBe(
      null,
    );
    expect(memeOverBed({ key: "boom-1", at: 1 }, meme, null).bedLufs).toBe(
      null,
    );
  });

  test("a silent meme sound is an error, not a pass", () => {
    expect(() =>
      memeOverBed({ key: "boom-1", at: 1 }, parts([[1.1, -120]]), null),
    ).toThrow(/silent/);
  });
});

test("parseMomentary reads the windows, the integrated loudness and the true peak of ffmpeg's log", () => {
  const log = [
    "[Parsed_ebur128_0 @ 0x1] t: 0.1  TARGET:-23 LUFS    M: -120.7 S:-120.7     I: -70.0 LUFS       LRA:   0.0 LU  FTPK: -inf dBFS  TPK: -inf dBFS",
    "[Parsed_ebur128_0 @ 0x1] t: 0.2  TARGET:-23 LUFS    M: -21.4 S:-120.7     I: -21.4 LUFS       LRA:   0.0 LU",
    "[Parsed_ebur128_0 @ 0x1] Summary:",
    "  Integrated loudness:",
    "    I:         -21.6 LUFS",
    "  True peak:",
    "    Peak:       -9.8 dBFS",
  ].join("\n");
  expect(parseMomentary(log)).toEqual({
    windows: [
      { t: 0.1, m: -120.7 },
      { t: 0.2, m: -21.4 },
    ],
    truePeakDbtp: -9.8,
    integratedLufs: -21.6,
  });
  expect(() => parseMomentary("no audio")).toThrow(/no loudness windows/);
});

test("a window of digital silence (M: nan) is silence, not a missing window", () => {
  // ffmpeg's log under a bed of pure silence: a list with its music off,
  // the finish sound over nothing (VX, 2026-10-29).
  const log = [
    "[Parsed_ebur128_357 @ 0x1] t: 37.1       TARGET:-23 LUFS    M:   nan S: -44.4     I: -34.2 LUFS       LRA:  10.9 LU  FTPK:  -inf  -inf dBFS  TPK: -15.2 -15.2 dBFS",
    "[Parsed_ebur128_357 @ 0x1] t: 37.2       TARGET:-23 LUFS    M:   nan S: -44.4     I: -34.2 LUFS       LRA:  11.2 LU  FTPK:  -inf  -inf dBFS  TPK: -15.2 -15.2 dBFS",
    "[Parsed_ebur128_357 @ 0x1] Summary:",
    "  True peak:",
    "    Peak:      -15.2 dBFS",
  ].join("\n");
  const bed = parseMomentary(log);
  expect(bed.windows).toEqual([
    { t: 37.1, m: -Infinity },
    { t: 37.2, m: -Infinity },
  ]);
  // A meme over it stands over nothing: no overLU, no error.
  const r = memeOverBed(
    { key: "trombone-2", at: 35.8 },
    parts([[37.2, -18]]),
    bed,
  );
  expect([r.bedLufs, r.overLU]).toEqual([null, null]);
});

test("memeLoudness rebuilds the meme alone and the bed, and measures each", () => {
  // Two 1 kHz tones, so the K-weighting is the same for both: the meme is
  // 12 dB over the music bed, and a click elsewhere is part of the bed.
  const dir = TEST_TMP.dir("mix-loudness-");
  const tone = (name: string, seconds: number, volume: number) => {
    const file = join(dir, `${name}.wav`);
    execFileSync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=1000:duration=${seconds}:sample_rate=44100`,
      "-af",
      `volume=${volume}`,
      "-ac",
      "2",
      file,
    ]);
    return file;
  };
  const music = tone("music", 4, 0.05);
  const meme = tone("meme", 1, 0.2);
  const click = tone("click", 0.05, 0.3);
  const r = memeLoudness({
    ffmpeg: "ffmpeg",
    cues: [
      { file: click, gain: 1, at: 0.2, rate: 1, meme: null },
      { file: meme, gain: 1, at: 2, rate: 1, meme: "boom-1" },
    ],
    totalSeconds: 4,
    music: [
      {
        file: music,
        start: 0,
        endAt: 4,
        bed: 1,
        volume: 1,
        fadeIn: 0.01,
        fadeOut: 0.01,
      },
    ],
  });
  expect(r.memes).toHaveLength(1);
  const [m] = r.memes;
  expect(m.key).toBe("boom-1");
  expect(m.at).toBe(2);
  expect(m.overLU).toBeCloseTo(20 * Math.log10(0.2 / 0.05), 0);
});

describe("ducking under an overlay clip's own sound (42f09bf8)", () => {
  const lengths: Record<string, number> = {
    "/m/dundun-1.mp3": 5.1,
    "/m/bell-1.mp3": 2,
    "/m/boom-1.mp3": 3,
    "/c/jjj.mp3": 3,
    "/a/pawn.wav": 0.2,
  };
  const secondsOf = (file: string) => lengths[file];
  const at = (file: string, t: number, meme: string | null) => ({
    file,
    gain: 1,
    at: t,
    rate: 1,
    meme,
  });

  test("a meme sound that still plays as the clip starts is ducked to the end of either", () => {
    const laugh = {
      ...at("/c/jjj.mp3", 10, "clip-gs-jjj-laugh"),
      ducksOthers: true,
    };
    const mixed = withDucks(
      [
        at("/m/dundun-1.mp3", 8.8, "dundun-1"), // plays to 13.9: ducked 10-13
        at("/m/bell-1.mp3", 5, "bell-1"), // ended at 7
        at("/m/boom-1.mp3", 11, "boom-1"), // starts after the clip: not ducked
        at("/a/pawn.wav", 9.9, null), // a click: the bed
        laugh,
      ],
      secondsOf,
    );
    expect(mixed.map((c) => c.duck ?? null)).toEqual([
      [[10, 13]],
      null,
      null,
      null,
      null,
    ]);
    // With no clip sound, no file length is read.
    expect(
      withDucks([at("/m/dundun-1.mp3", 8.8, "dundun-1")], () => {
        throw new Error("read a length");
      })[0].duck,
    ).toBeUndefined();
  });

  test("a cut cue ends early with a fade, and is not ducked after its end", () => {
    const dundun = at("/m/dundun-1.mp3", 8.8, "dundun-1");
    const clip = { ...at("/o/audio.wav", 10, "clip-x"), ducksOthers: true };
    const duckOf = (cue: typeof dundun & { cut?: number }) =>
      withDucks([cue, clip], () => 5)[0].duck;
    expect(duckOf(dundun)).toEqual([[10, 13.8]]);
    expect(duckOf({ ...dundun, cut: 1 })).toBeUndefined();
    expect(cueEnd({ ...dundun, cut: 1.2 }, 13.9)).toBeCloseTo(10);
    expect(cueEnd({ ...dundun, cut: 9 }, 13.9)).toBe(13.9);
    expect(cueEnd(dundun, 13.9)).toBe(13.9);
    const { chains } = mixGraph({
      cues: [{ ...dundun, cut: 1.2 }],
      totalSeconds: 20,
      music: [],
    });
    expect(chains[0]).toBe(
      "[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo," +
        "atrim=0:1.200,afade=t=out:st=0.950:d=0.25,adelay=8800:all=1,volume=1[a0]",
    );
  });

  test("cutBeforeLoud: a cut that ends a sound before its loud part", () => {
    const cue = { at: 10, cut: 1.2 };
    expect(cutBeforeLoud(cue, 10.1)).toBe(false);
    // In the fade, and after the end.
    expect(cutBeforeLoud(cue, 11)).toBe(true);
    expect(cutBeforeLoud(cue, 11.5)).toBe(true);
    expect(cutBeforeLoud({ at: 10 }, 11.5)).toBe(false);
  });

  test("mixGraph turns a ducked cue down over its spans, ramped", () => {
    const { chains } = mixGraph({
      cues: [{ ...at("/m/dundun-1.mp3", 8.8, "dundun-1"), duck: [[10, 13]] }],
      totalSeconds: 20,
      music: [],
    });
    expect(chains[0]).toBe(
      "[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo," +
        `adelay=8800:all=1,volume=1,volume='${duckExpression([[10, 13]])}':eval=frame[a0]`,
    );
    expect(duckExpression([[10, 13]])).toBe(
      "(1-0.9000*min(1,max(0,(t-10.000)/0.1))*min(1,max(0,(13.000-t)/0.1)))",
    );
  });

  test("in ffmpeg, a ducked tone is DUCK_DB down under the clip, and the clip's line names it", () => {
    const dir = TEST_TMP.dir("mix-duck-");
    // `volume` is an ffmpeg expression of t: the voice starts quiet, as
    // JJJ smirks before he laughs, so its loudest window is inside the duck.
    // Near -22 LUFS, so the ducked tone (-42) is over the -45 floor.
    const tone = (name: string, seconds: number, volume: string) => {
      const file = join(dir, `${name}.wav`);
      execFileSync("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=1000:duration=${seconds}:sample_rate=44100`,
        "-af",
        `volume='${volume}':eval=frame`,
        "-ac",
        "2",
        file,
      ]);
      return file;
    };
    const held = tone("held", 4, "0.9");
    const voice = tone("voice", 1.5, "if(lt(t,0.5),0.09,0.9)");
    expect(soundSeconds("ffmpeg", held)).toBeCloseTo(4, 2);
    const cues = withDucks(
      [
        { file: held, gain: 1, at: 0, rate: 1, meme: "dundun-1" },
        {
          file: voice,
          gain: 1,
          at: 2,
          rate: 1,
          meme: "clip-x",
          ducksOthers: true,
        },
      ],
      (f) => soundSeconds("ffmpeg", f),
    );
    expect(cues[0].duck).toEqual([[2, 3.5]]);
    const r = memeLoudness({
      ffmpeg: "ffmpeg",
      cues,
      totalSeconds: 5,
      music: [],
    });
    const [heldLine, voiceLine] = r.memes;
    // The held tone's own loudest window is before the duck, at full level;
    // under the voice it is DUCK_DB down: the voice stands that far over it.
    expect(voiceLine.under).toHaveLength(1);
    expect(voiceLine.under[0].key).toBe("dundun-1");
    const margin = voiceLine.memeLufs - voiceLine.under[0].lufs;
    expect(Math.abs(margin + DUCK_DB)).toBeLessThan(1);
    expect(Math.abs(heldLine.memeLufs - voiceLine.memeLufs)).toBeLessThan(0.2);
  });

  test("memesUnder lists the other memes heard in a meme's loudest window, loudest first", () => {
    const memes = [
      at("/c/jjj.mp3", 10, "clip-gs-jjj-laugh"),
      at("/m/dundun-1.mp3", 8.8, "dundun-1"),
      at("/m/boom-1.mp3", 20, "boom-1"),
      at("/m/bell-1.mp3", 9, "bell-1"),
      at("/m/bell-2.mp3", 9, "bell-2"),
    ];
    const alone = [
      parts([
        [10.4, -30],
        [10.8, -21],
      ]),
      parts([
        [10.4, -20],
        [10.8, -22.5],
      ]),
      parts([
        [20.4, -21],
        [10.8, -120],
      ]),
      parts([[10.8, -35]]),
      // Not heard: under the -45 floor (qKe ply 12: the laugh at -61.4
      // in dundun-1's loudest window, 2026-11-19).
      parts([[10.8, -61.4]]),
    ];
    expect(memesUnder(0, memes, alone)).toEqual([
      { key: "dundun-1", lufs: -22.5 },
      { key: "bell-1", lufs: -35 },
    ]);
  });
});

describe("mixGraph", () => {
  const FORMAT =
    "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo";
  const cues = [{ file: "/a/pawn.wav", gain: 0.5, at: 2, rate: 1, meme: null }];
  const part = {
    file: "/s/song1.mp3",
    start: 1.25,
    endAt: 30.5,
    bed: 0.35,
    volume: 0.3,
    fadeIn: 1.6,
    fadeOut: 2,
  };

  test("one music part gives the graph of the renders before music cues", () => {
    // The chains of 2026-10-28 main (d4b3e30e): a one-cue EDL renders the
    // same MP4 as the string "music" did.
    expect(mixGraph({ cues, totalSeconds: 33, music: [part] }).chains).toEqual([
      `[0:a]${FORMAT},adelay=2000:all=1,volume=0.5[a0]`,
      "[a0]amix=inputs=1:normalize=0:dropout_transition=0,apad,atrim=0:33.000[fx]",
      `[1:a]${FORMAT},atrim=0:31.750,afade=t=in:st=0:d=1.6,volume='if(lt(t,27.250),1,if(lt(t,29.250),1-(1-0.35)*(t-27.250)/2,0.35))':eval=frame,volume=0.3,adelay=1250:all=1[mus]`,
      "[fx][mus]amix=inputs=2:normalize=0:dropout_transition=0[mix]",
    ]);
  });

  test("several parts each start at their own second and add up under the effects", () => {
    const second = { ...part, file: "/s/song5.mp3", start: 12, fadeIn: 0.25 };
    const first = { ...part, endAt: 13, bed: 0, fadeOut: 1 };
    const { inputs, chains } = mixGraph({
      cues,
      totalSeconds: 33,
      music: [first, second],
    });
    expect(inputs).toEqual([
      "-i",
      "/a/pawn.wav",
      "-i",
      "/s/song1.mp3",
      "-i",
      "/s/song5.mp3",
    ]);
    expect(chains.slice(2)).toEqual([
      `[1:a]${FORMAT},atrim=0:31.750,afade=t=in:st=0:d=1.6,afade=t=out:st=10.750:d=1,volume=0.3,adelay=1250:all=1[m0]`,
      `[2:a]${FORMAT},atrim=0:21.000,afade=t=in:st=0:d=0.25,volume='if(lt(t,16.500),1,if(lt(t,18.500),1-(1-0.35)*(t-16.500)/2,0.35))':eval=frame,volume=0.3,adelay=12000:all=1[m1]`,
      "[m0][m1]amix=inputs=2:normalize=0:dropout_transition=0[mus]",
      "[fx][mus]amix=inputs=2:normalize=0:dropout_transition=0[mix]",
    ]);
  });

  test("music with no cues ends the music bus at [mix]", () => {
    const { chains } = mixGraph({
      cues: [],
      totalSeconds: 33,
      music: [part, { ...part, start: 12 }],
    });
    expect(chains.at(-1)).toBe(
      "[m0][m1]amix=inputs=2:normalize=0:dropout_transition=0,apad,atrim=0:33.000[mix]",
    );
    expect(() => mixGraph({ cues: [], totalSeconds: 33, music: [] })).toThrow(
      "nothing to mix",
    );
  });
});

describe("silence", () => {
  test("silences, and one still open at the end", () => {
    const stderr = [
      "[silencedetect @ 0x1] silence_start: 0",
      "[silencedetect @ 0x1] silence_end: 0.897256 | silence_duration: 0.897256",
      "[silencedetect @ 0x1] silence_start: 46.35",
    ].join("\n");
    expect(parseSilences(stderr, 47.2)).toEqual([
      { start: 0, end: 0.9, seconds: 0.9 },
      { start: 46.35, end: 47.2, seconds: 0.85 },
    ]);
  });

  test("the silences over the rules: 1.5 s anywhere, 0.6 s inside the opening", () => {
    const gaps = [
      { start: 1.77, end: 2.43, seconds: 0.66 },
      { start: 10.2, end: 11.0, seconds: 0.8 },
      { start: 15.99, end: 17.6, seconds: 1.61 },
    ];
    expect(silencesOverRules(gaps, [0.9, 5.5])).toEqual([
      { start: 1.77, end: 2.43, seconds: 0.66, rule: OPENING_SILENCE_SECONDS },
      { start: 15.99, end: 17.6, seconds: 1.61, rule: SILENCE_SECONDS },
    ]);
    // With no VS overlay, only the 1.5 s rule.
    expect(silencesOverRules(gaps, null).map((g) => g.start)).toEqual([15.99]);
    // Only the part inside the opening counts there.
    expect(
      silencesOverRules([{ start: 5.0, end: 6.0, seconds: 1.0 }], [0.9, 5.5]),
    ).toEqual([]);
    expect(SILENCE_FILTER).toBe("silencedetect=noise=-45dB:d=0.6");
  });

  test("a puzzle's quiet hold is left out, and what is left on each side is held to the rules", () => {
    // The rewind's whir ends at 40.1 s, the hold runs 40.3-43.8 s, and the
    // loop tail is quiet to the end.
    const gaps = [{ start: 40.1, end: 44.3, seconds: 4.2 }];
    expect(silencesOverRules(gaps, null, [40.3, 43.8])).toEqual([]);
    expect(silencesOverRules(gaps, null)).toHaveLength(1);
    // A quiet stretch of 1.6 s before the hold still breaks the rule.
    expect(
      silencesOverRules(
        [{ start: 38.0, end: 44.3, seconds: 6.3 }],
        null,
        [39.6, 43.8],
      ),
    ).toEqual([
      { start: 38.0, end: 39.6, seconds: 1.6, rule: SILENCE_SECONDS },
    ]);
  });
});

describe("the master", () => {
  test("one gain to MASTER_LUFS, then the true-peak limiter with no auto level", () => {
    const { gainDb, filters } = masterFilters(-25.8);
    expect(gainDb).toBe(11.8);
    expect(filters).toContain("volume=11.8dB,aresample=176400,");
    expect(filters).toContain(":level=0:");
    expect(filters.endsWith("aresample=44100")).toBe(true);
    expect(() => masterFilters(-Infinity)).toThrow("silent");
  });

  test("an encode that overshoots the peak gets one more with the limit lowered by the overshoot", () => {
    expect(masterRetryLimit(-2, -0.7)).toBe(-2.5);
    expect(masterFilters(-25.8, -2.5).filters).toContain("limit=0.7499:");
  });

  test("masterRetry: a peak overshoot lowers the limit; a loudness under the target adds the shortfall; else done", () => {
    const start = { limitDbtp: -2, makeupDb: 0 };
    expect(masterRetry(start, { lufs: -14, truePeakDbtp: -0.7 })).toMatchObject(
      { limitDbtp: -2.5, makeupDb: 0 },
    );
    // VX-IPenv with no music, 2026-10-29: the limiter left -15.1 LUFS.
    expect(
      masterRetry(start, { lufs: -15.1, truePeakDbtp: -1.4 }),
    ).toMatchObject({ limitDbtp: -2, makeupDb: 1.1 });
    expect(
      masterRetry(
        { limitDbtp: -2, makeupDb: 1.1 },
        { lufs: -14.6, truePeakDbtp: -1.4 },
      ),
    ).toMatchObject({ limitDbtp: -2, makeupDb: 1.7 });
    expect(masterRetry(start, { lufs: -14.4, truePeakDbtp: -1.4 })).toBeNull();
    expect(masterRetry(start, { lufs: -13.2, truePeakDbtp: -1.4 })).toBeNull();
    expect(masterFilters(-25.8, -2, 1.1).gainDb).toBe(12.9);
  });

  test("runMaster encodes again until the master is done, at most MASTER_ENCODES times", () => {
    // A limiter that keeps only 40% of each dB of make-up gain.
    interface Settings {
      limitDbtp: number;
      makeupDb: number;
    }
    const tenthOf = (x: number) => Math.round(x * 10) / 10;
    const seen: Settings[] = [];
    const lines: string[] = [];
    const fake = ({ limitDbtp, makeupDb }: Settings) => {
      seen.push({ limitDbtp, makeupDb });
      return { lufs: tenthOf(-15.1 + 0.4 * makeupDb), truePeakDbtp: -1.4 };
    };
    expect(runMaster(fake, (l) => lines.push(l))).toEqual({
      lufs: -14.4,
      truePeakDbtp: -1.4,
    });
    expect(seen).toEqual([
      { limitDbtp: -2, makeupDb: 0 },
      { limitDbtp: -2, makeupDb: 1.1 },
      { limitDbtp: -2, makeupDb: 1.8 },
    ]);
    expect(seen.length).toBeLessThanOrEqual(MASTER_ENCODES);
    expect(lines[0]).toContain("-15.1 LUFS");
    // A master that is done at once is encoded once.
    let n = 0;
    runMaster(
      () => {
        n += 1;
        return { lufs: -14, truePeakDbtp: -1.4 };
      },
      (line) => lines.push(line),
    );
    expect(n).toBe(1);
  });

  test("v-2026-10-30-5's master, measured 2026-10-30: two peak steps between two gain steps pass in MASTER_ENCODES", () => {
    // The AAC overshoot does not shrink steadily with the limit. The
    // numbers the render logged: -14.9 LUFS (encodes 1 and 4), -0.7 and
    // -0.1 dBTP (2 and 3), and the last encode. The others only sit on
    // the same side of the gate as the render's.
    const measured: Record<string, { lufs: number; truePeakDbtp: number }> = {
      "-2/0": { lufs: -14.9, truePeakDbtp: -1.5 },
      "-2/0.9": { lufs: -14.4, truePeakDbtp: -0.7 },
      "-2.5/0.9": { lufs: -14.5, truePeakDbtp: -0.1 },
      "-3.6/0.9": { lufs: -14.9, truePeakDbtp: -2.8 },
      "-3.6/1.8": { lufs: -14.4, truePeakDbtp: -2 },
    };
    const seen: string[] = [];
    const lines: string[] = [];
    const master = runMaster(
      ({ limitDbtp, makeupDb }: { limitDbtp: number; makeupDb: number }) => {
        const key = `${limitDbtp}/${makeupDb}`;
        seen.push(key);
        return measured[key];
      },
      (line) => lines.push(line),
    );
    expect(seen).toEqual(Object.keys(measured));
    expect(lines).toHaveLength(4);
    expect(seen.length).toBeLessThanOrEqual(MASTER_ENCODES);
    expect(masterFault(master)).toBeNull();
  });

  test("the gate: -15 to -13 LUFS, true peak at most -1 dBTP", () => {
    expect(masterFault({ lufs: -14.1, truePeakDbtp: -1.3 })).toBeNull();
    expect(masterFault({ lufs: -15.2, truePeakDbtp: -2 })).toContain("outside");
    expect(masterFault({ lufs: -12.9, truePeakDbtp: -2 })).toContain("outside");
    expect(masterFault({ lufs: -14, truePeakDbtp: -0.8 })).toContain(
      "true peak",
    );
  });

  test("a quiet mix with a loud hit reaches the feed level, under the peak limit, and keeps the hit over the bed", () => {
    // A bed 26 dB under full scale and a hit 20 dB over it: the gain alone
    // would clip the hit, so the limiter must hold it.
    const dir = TEST_TMP.dir("mix-master-");
    const tone = (name: string, seconds: number, volume: number) => {
      const file = join(dir, `${name}.wav`);
      execFileSync("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=1000:duration=${seconds}:sample_rate=44100`,
        "-af",
        `volume=${volume}`,
        "-ac",
        "2",
        file,
      ]);
      return file;
    };
    const graph = mixGraph({
      cues: [
        { file: tone("bed", 6, 0.05), gain: 1, at: 0, rate: 1, meme: null },
        { file: tone("hit", 0.5, 0.5), gain: 1, at: 3, rate: 1, meme: null },
      ],
      totalSeconds: 6,
      music: [],
    });
    const { gainDb, filters } = masterFilters(
      mixIntegrated("ffmpeg", graph, ""),
    );
    const out = join(dir, "master.m4a");
    execFileSync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      ...graph.inputs,
      "-filter_complex",
      [...graph.chains, `[mix]${filters}[out]`].join(";"),
      "-map",
      "[out]",
      "-c:a",
      "aac",
      "-b:a",
      MASTER_AAC_BITRATE,
      out,
    ]);
    const master = measureMaster("ffmpeg", out, gainDb);
    expect(master.gainDb).toBeGreaterThan(10);
    expect(Math.abs(master.lufs - MASTER_LUFS)).toBeLessThan(0.6);
    expect(masterFault(master)).toBeNull();
  });
});
