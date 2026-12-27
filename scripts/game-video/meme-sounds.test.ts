import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { KNOCK_FAMILY } from "./edl.mjs";
import {
  KNOWN_FADE_OUTS,
  LEAD_INS,
  MEME_FAMILIES,
  MEME_SOUNDS,
  OUR_CUTS,
  SOUND_HITS,
  VOICE_FAMILIES,
  VOICE_KEYS,
  VOCAL_FAMILIES,
  VOCAL_KEYS,
  isNarrationClash,
  isVoice,
  memeGain,
  memeGainIn,
  memeLevel,
  NARRATED_VOICE_LUFS,
} from "./meme-sounds.mjs";

describe("meme sounds", () => {
  test("every knock sound has its hits, and every hit list is a known clip's, in order, in its first second", () => {
    const knocks = Object.keys(MEME_SOUNDS).filter(
      (k) => k.replace(/-\d+$/, "") === KNOCK_FAMILY,
    );
    expect(knocks.length).toBeGreaterThan(0);
    for (const key of knocks) expect(key in SOUND_HITS).toBe(true);
    for (const [key, hits] of Object.entries(SOUND_HITS)) {
      expect(key in MEME_SOUNDS).toBe(true);
      expect(hits.length).toBeGreaterThan(0);
      expect([...hits].sort((a, b) => a - b)).toEqual(hits);
      expect(hits[0]).toBeGreaterThanOrEqual(0);
      expect(hits.at(-1)).toBeLessThan(1);
      // A tap is one move to the wall and back (stage.html KNOCK_IN and
      // KNOCK_BACK, 0.19 s): two hits closer than that are one tap.
      for (let i = 1; i < hits.length; i += 1) {
        expect(hits[i] - hits[i - 1]).toBeGreaterThanOrEqual(0.19);
      }
    }
  });

  test("every lead-in is a known clip's, between the detector's 50 ms and 1 s", () => {
    for (const [key, seconds] of Object.entries(LEAD_INS)) {
      expect(key in MEME_SOUNDS).toBe(true);
      expect(seconds).toBeGreaterThanOrEqual(0.05);
      expect(seconds).toBeLessThan(1);
    }
    expect(LEAD_INS["trombone-1"]).toBe(0.23); // task 5bb4d518
  });

  test("every voice family is a family of the table", () => {
    expect(VOICE_FAMILIES.filter((f) => !(f in MEME_FAMILIES))).toEqual([]);
  });

  test("a voice is a sound with spoken words: a voice family, or one clip of a mixed family", () => {
    expect(VOICE_KEYS.filter((k) => !(k in MEME_SOUNDS))).toEqual([]);
    expect(isVoice("win-1")).toBe(true); // "Emotional damage"
    expect(isVoice("win-2")).toBe(false); // the GTA jingle
    expect(isVoice("fuahhh-2")).toBe(true);
    expect(isVoice("scared-1")).toBe(true); // "oh no"
    expect(isVoice("scared-2")).toBe(false); // a scream
    expect(isVoice("ooh-1")).toBe(false); // a crowd off screen
    expect(isVoice("ambulance-1")).toBe(true);
    expect(isVoice("nono-1")).toBe(true); // "Oh no no no no" (HLRQ vet, 2026-12-19)
  });

  test("the narrator keeps off every human voice, with words or not (C103)", () => {
    expect(VOCAL_FAMILIES.filter((f) => !(f in MEME_FAMILIES))).toEqual([]);
    expect(VOCAL_KEYS.filter((k) => !(k in MEME_SOUNDS))).toEqual([]);
    for (const key of ["nono-1", "gasp-2", "scared-3", "scared-2", "laugh-2"]) {
      expect([key, isNarrationClash(key)]).toEqual([key, true]);
    }
    // A crowd, a sting and a gulp have no voice to clash with.
    for (const key of ["ooh-1", "sting-1", "gulp-1", "violin-1"]) {
      expect([key, isNarrationClash(key)]).toEqual([key, false]);
    }
    // A gasp needs no speaker on screen: it has no words.
    expect(isVoice("gasp-2")).toBe(false);
  });

  test("a narrated video keeps each voice meme under the narrator, and every other sound as it is (C106)", () => {
    const db = (key: keyof typeof MEME_SOUNDS) =>
      memeLevel(key) +
      20 * Math.log10(memeGainIn(key, { narrated: true }) / memeGain(key));
    for (const key of Object.keys(
      MEME_SOUNDS,
    ) as (keyof typeof MEME_SOUNDS)[]) {
      expect(memeGainIn(key, { narrated: false })).toBe(memeGain(key));
      if (isVoice(key)) {
        expect(db(key)).toBeLessThanOrEqual(NARRATED_VOICE_LUFS + 1e-9);
      } else {
        expect(memeGainIn(key, { narrated: true })).toBe(memeGain(key));
      }
    }
    // getout-1 (4Q5C) and laugh-2 (HLRQ), the two Nil heard as too loud.
    expect(db("getout-1")).toBeCloseTo(NARRATED_VOICE_LUFS, 9);
    expect(db("laugh-2")).toBeCloseTo(NARRATED_VOICE_LUFS, 9);
  });

  test("each of our cuts ends in silence or at its upload's end, or is a known fade-out", () => {
    const cuts = Object.entries(OUR_CUTS);
    expect(cuts.filter(([key]) => !(key in MEME_SOUNDS))).toEqual([]);
    expect(
      cuts
        .filter(([, cut]) => cut.end === "fade")
        .map(([key]) => key)
        .sort(),
    ).toEqual(Object.keys(KNOWN_FADE_OUTS).sort());
    expect(
      cuts.filter(
        ([, cut]) => !["silence", "file-end", "fade"].includes(cut.end),
      ),
    ).toEqual([]);
  });

  test("every cut in meme-sounds.md's Made from tables is in OUR_CUTS", () => {
    // A row of a "| Key | Made from |" table: our cut of a file, unless it
    // is made by ffmpeg with no input.
    const doc = readFileSync(join(import.meta.dir, "meme-sounds.md"), "utf8");
    const made: string[] = [];
    let inTable = false;
    for (const line of doc.split("\n")) {
      const cells = line.split("|").map((c) => c.trim());
      if (/^\|\s*Key\s*\|\s*Made from\s*\|/.test(line)) inTable = true;
      else if (!line.startsWith("|")) inTable = false;
      else if (inTable && !/^-+$/.test(cells[1] ?? "")) {
        if (!(cells[2] ?? "").startsWith("ffmpeg (no input)")) {
          made.push(cells[1] ?? "");
        }
      }
    }
    expect(made.length).toBeGreaterThan(15);
    expect(made.filter((key) => !(key in OUR_CUTS))).toEqual([]);
    expect(Object.keys(OUR_CUTS).filter((key) => !made.includes(key))).toEqual(
      [],
    );
  });
});
