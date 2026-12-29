import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  firstNamed,
  introOrder,
  sideWords,
  voicedWalkPlan,
} from "./intro-voice.mjs";

const NAMES = ["Bro", "Bot"];
const BLUE =
  "bro plays blue, the bot plays red. each cat hunts the other mouse.";
const RED =
  "bro plays red, the bot plays blue. each cat hunts the other mouse.";

/** A speech file: a tone with these pauses, as narrate.mjs writes it. */
const speech = (seconds: number, pauses: [number, number][]) => {
  const rate = 24000;
  const samples = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + 2 * samples);
  wav.write("data", 36, "latin1");
  wav.writeUInt32LE(rate, 24);
  for (let i = 0; i < samples; i += 1) {
    const t = i / rate;
    const quiet = pauses.some(([a, b]) => t >= a && t < b);
    wav.writeInt16LE(quiet ? 0 : i % 2 ? 6000 : -6000, 44 + 2 * i);
  }
  return wav;
};
/** The pauses of two of the sulafat voice's takes, measured 2026-12-29. */
const BLUE_TAKE = speech(4.46, [
  [0.22, 0.26],
  [0.56, 0.6],
  [1.04, 1.08], // the comma
  [1.58, 1.68], // the "t" of "bot"
  [2.4, 2.9],
]);
const RED_TAKE = speech(4.44, [
  [1.04, 1.3], // the comma
  [1.46, 1.64],
  [1.82, 1.88],
  [2.12, 2.18],
  [2.46, 3],
]);
const close = (
  words: ReturnType<typeof sideWords>,
  want: Record<string, number>,
) => {
  if (!words) throw new Error("no words");
  for (const [k, v] of Object.entries(want)) {
    expect(words[k as "second"]).toBeCloseTo(v, 2);
  }
};

describe("introOrder", () => {
  const nameOf = (bro: number) => (id: number) => (id === bro ? "Bro" : "Bot");
  test("bro's walk is first, whoever moves first", () => {
    expect(introOrder(1, 2, nameOf(2))).toEqual([2, 1]);
    expect(introOrder(2, 1, nameOf(2))).toEqual([2, 1]);
  });
  test("with no bro, the first mover's is", () => {
    const nameOf = (id: number) => (id === 1 ? "Red" : "Blue");
    expect(introOrder(2, 1, nameOf)).toEqual([2, 1]);
  });
});

describe("firstNamed", () => {
  test("the side a line names first", () => {
    expect(firstNamed(BLUE, NAMES)).toBe(0);
    expect(firstNamed("the bot plays red, bro plays blue.", NAMES)).toBe(1);
    expect(firstNamed("the bot's cat has one job.", NAMES)).toBe(1);
  });
  test("null for a line that names none, and no name inside a word", () => {
    expect(firstNamed("each cat hunts the other mouse.", NAMES)).toBeNull();
    expect(firstNamed("both cats are brown.", NAMES)).toBeNull();
  });
});

describe("sideWords", () => {
  test("the comma's pause, not the longer one inside the words after it", () => {
    const words = sideWords(BLUE, NAMES, BLUE_TAKE);
    close(words, { firstEnd: 1.04, second: 1.08, secondEnd: 2.4 });
    expect(words?.guessed).toBe(false);
  });
  test("another take of the line has its own times", () => {
    close(sideWords(RED, NAMES, RED_TAKE), {
      firstEnd: 1.04,
      second: 1.3,
      secondEnd: 2.46,
    });
  });
  test("a line of only the two sides ends with its file", () => {
    close(
      sideWords(
        "bro plays red, the bot plays blue.",
        NAMES,
        speech(2.4, [[1, 1.2]]),
      ),
      { second: 1.2, secondEnd: 2.4 },
    );
  });
  test("no pause at the comma: the letters' place, and it says so", () => {
    const words = sideWords(BLUE, NAMES, speech(4.46, [[2.4, 2.9]]));
    expect(words?.guessed).toBe(true);
    expect(words?.second).toBeGreaterThan(1);
    expect(words?.second).toBeLessThan(1.3);
  });
  test("a side's words can start before its name, and never end before they start", () => {
    // The sentence's end is the longest pause, and near the comma's place
    // there is none (a take of the marlowe voice, VR1 255 N1).
    const words = sideWords(
      "red is bro, blue is the bot. catch the other mouse to win.",
      NAMES,
      speech(4.4, [
        [0.88, 1.08],
        [2.08, 2.8],
      ]),
    );
    close(words, { firstEnd: 0.88, second: 1.08, secondEnd: 2.08 });
  });
  test("no pause but the sentence's end: still in order", () => {
    const words = sideWords(
      "red is bro, blue is the bot. catch the other mouse to win.",
      NAMES,
      speech(4.4, [[2.08, 2.8]]),
    );
    expect(words?.guessed).toBe(true);
    expect(words?.second).toBeLessThan(2.08);
    expect(words?.firstEnd).toBeLessThanOrEqual(words?.second ?? 0);
  });
  test("null when the line has no part for each side", () => {
    for (const text of [
      "each cat hunts the other mouse.",
      "bro is blue. his cat hunts the red mouse.",
      "bro's cat hunts the bot's mouse.",
    ]) {
      expect(sideWords(text, NAMES, BLUE_TAKE)).toBeNull();
    }
  });
});

describe("voicedWalkPlan", () => {
  const walks = [8, 20].map((n) => ({
    points: Array.from({ length: n + 1 }, () => 0),
  }));
  const words = { firstEnd: 1.04, second: 1.3, secondEnd: 2.46 };
  test("each walk starts with its words and is whole as they end", () => {
    const [bro, bot] = voicedWalkPlan(walks, words, {
      from: 0,
      nameSeconds: 0,
    });
    expect(bro.start).toBe(0);
    expect(bot.start).toBe(1.3);
    expect(bro.start + bro.draw).toBeLessThanOrEqual(1.04);
    expect(bot.start + bot.draw).toBeLessThanOrEqual(2.46);
    expect(bro.fadeAt).toBeCloseTo(bot.start + bot.draw, 9);
  });
  test("a walk draws faster when its words are short", () => {
    const [, bot] = voicedWalkPlan(
      walks,
      { ...words, secondEnd: 1.8 },
      { from: 0, nameSeconds: 0 },
    );
    expect(bot.draw).toBeCloseTo(0.5, 9);
  });
  test("a line that starts later takes both walks with it", () => {
    const [bro, bot] = voicedWalkPlan(walks, words, {
      from: 0.25,
      nameSeconds: 0,
    });
    expect([bro.start, bot.start]).toEqual([0.25, 1.55]);
  });
  test("the second name keeps its time on screen, however short its walk", () => {
    const [, bot] = voicedWalkPlan(walks, words, { from: 0, nameSeconds: 2.5 });
    expect(bot.fadeAt + 0.3 - bot.start).toBeCloseTo(2.5, 9);
  });
});

test("the renderer times and orders its opening with these", () => {
  const source = readFileSync(
    new URL("./render-game-video.mjs", import.meta.url),
    "utf8",
  );
  expect(source).toContain("const introPlan = planIntro();");
  expect(source).not.toContain("introWalkPlan(INTRO_WALKS)");
});
