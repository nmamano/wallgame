/**
 * The meme sound table and Nil's listening page: every key has a family the
 * director can read, the level the page shows is the level a video plays,
 * and a choice reaches the file the direct step reads.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  MEME_SOUNDS,
  MEME_FAMILIES,
  MEME_SOURCE_NOTES,
  MEME_TARGET_LUFS,
  MEME_TRUE_PEAK_CEILING,
  MEME_TRIMS_DB,
  ONE_SOUND_PAIRS,
  levelGain,
  memeFamily,
  memeGain,
  memeLevel,
  memeTrimDb,
} from "../meme-sounds.mjs";
import { OVERLAYS } from "../overlays.mjs";
import {
  claimRisk,
  openSoundPicks,
  soundFile,
  soundList,
  defaultSlots,
  MEME_DIR,
  RARE_MEMES,
  recentVideos,
  repeatedMemeNotes,
  windowLines,
} from "./sounds.mjs";
import {
  claimRiskLines,
  createDaily,
  dislikedSoundNotes,
  lastMoveSoundNotes,
} from "./routes.mjs";
import { testTmp } from "../test-tmp";

/** This file's temp dirs, removed after its tests (cb84d862). */
const TEST_TMP = testTmp();

/**
 * Every app this file's tests make, stopped after them: an app left running
 * keeps its schedule's timer, which ticks on a removed dir (cb84d862).
 */
const DAILIES: { stop: () => void }[] = [];
afterAll(() => DAILIES.forEach((d) => d.stop()));
const stopLater = <T extends { stop: () => void }>(daily: T) => {
  DAILIES.push(daily);
  return daily;
};

const tempDir = () => TEST_TMP.dir("meme-sounds-test-");
const keys = Object.keys(MEME_SOUNDS) as (keyof typeof MEME_SOUNDS)[];

describe("the sound table", () => {
  test("every key is <family>-<n>, and every family has a moment", () => {
    for (const key of keys) {
      expect(key).toMatch(/^[a-z]+-\d+$/);
      expect(MEME_FAMILIES).toHaveProperty(memeFamily(key));
    }
    expect(new Set(keys.map(memeFamily))).toEqual(
      new Set(Object.keys(MEME_FAMILIES)),
    );
  });

  test("every source note is for a key of the table", () => {
    for (const key of Object.keys(MEME_SOURCE_NOTES)) {
      expect(MEME_SOUNDS).toHaveProperty(key);
    }
  });

  test("the level is the target, or lower where the true peak limits it, then the trim", () => {
    for (const key of keys) {
      const { truePeak } = MEME_SOUNDS[key];
      // Without its trim (Nil's ear), the level meets one of the limits.
      const level = memeLevel(key) - memeTrimDb(key);
      const peak = truePeak + 20 * Math.log10(memeGain(key)) - memeTrimDb(key);
      expect(level).toBeLessThanOrEqual(MEME_TARGET_LUFS + 1e-9);
      expect(peak).toBeLessThanOrEqual(MEME_TRUE_PEAK_CEILING + 1e-9);
      // One of the two limits is reached.
      expect(
        Math.abs(level - MEME_TARGET_LUFS) < 1e-9 ||
          Math.abs(peak - MEME_TRUE_PEAK_CEILING) < 1e-9,
      ).toBe(true);
    }
  });

  test("a trim lowers its sound by its dB and only that sound, and is never a boost", () => {
    for (const key of Object.keys(
      MEME_TRIMS_DB,
    ) as (keyof typeof MEME_SOUNDS)[]) {
      const db = memeTrimDb(key);
      expect(MEME_SOUNDS).toHaveProperty(key);
      expect(db).toBeLessThan(0);
      expect(memeLevel(key)).toBeCloseTo(
        MEME_SOUNDS[key].lufs +
          20 * Math.log10(levelGain(MEME_SOUNDS[key])) +
          db,
        9,
      );
    }
    expect(memeTrimDb("getout-1")).toBe(-3.0);
    expect(memeTrimDb("laugh-2")).toBe(-1.5);
    expect(memeTrimDb("evillaugh-2")).toBe(0);
  });
});

describe("best, ok or disliked", () => {
  test("a choice is saved, cleared by ok, and only for a known sound", () => {
    const root = tempDir();
    const picks = openSoundPicks(root);
    picks.set("boom-1", "best");
    picks.set("oof-2", "disliked");
    expect(picks.disliked()).toEqual(["oof-2"]);
    const saved = JSON.parse(readFileSync(picks.path, "utf8")) as Record<
      string,
      { choice: string }
    >;
    expect(saved["boom-1"].choice).toBe("best");
    picks.set("oof-2", "ok");
    expect(picks.disliked()).toEqual([]);
    expect(picks.read()).not.toHaveProperty("oof-2");
    expect(() => picks.set("boom-99", "best")).toThrow("not known");
    expect(() => picks.set("boom-1", "keep")).toThrow("best, ok, disliked");
    expect(() => picks.set("boom-1", null)).toThrow("best, ok, disliked");
    expect(() => picks.set("toString", "best")).toThrow("not known");
  });

  test("a file of keep and drop is written once as best and disliked", () => {
    const root = tempDir();
    const path = join(root, "sound-picks.json");
    writeFileSync(
      path,
      JSON.stringify({
        "boom-1": { choice: "keep", at: "2026-10-25T10:00:00.000Z" },
        "oof-2": { choice: "drop", at: "2026-10-25T10:01:00.000Z" },
      }),
    );
    const picks = openSoundPicks(root);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      "boom-1": { choice: "best", at: "2026-10-25T10:00:00.000Z" },
      "oof-2": { choice: "disliked", at: "2026-10-25T10:01:00.000Z" },
    });
    expect(picks.disliked()).toEqual(["oof-2"]);
    // A file with the new names is not written again (a write renames a new
    // file over it).
    const before = statSync(path).ino;
    openSoundPicks(root);
    expect(statSync(path).ino).toBe(before);
  });

  test("the VS and finish defaults are labelled, and a dislike of one is allowed", () => {
    const defaults = defaultSlots();
    // Both slots of DEFAULT_SLOT_SOUNDS (edl.mjs), each a table key.
    for (const key of Object.keys(defaults))
      expect(MEME_SOUNDS).toHaveProperty(key);
    const slots = Object.values(defaults).join(" and ").split(" and ").sort();
    expect(slots).toEqual(["the VS card", "the finish"]);

    const picks = openSoundPicks(tempDir());
    const [finish] = Object.entries(defaults).find(([, s]) =>
      s.includes("the finish"),
    )!;
    picks.set(finish, "disliked");
    expect(picks.disliked()).toEqual([finish]);
    const row = soundList(picks.read()).find((s) => s.key === finish);
    expect(row?.defaultFor).toContain("the finish");
  });

  test("the list carries each sound's choice, family and level", () => {
    const list = soundList({ "ding-2": { choice: "best", at: "x" } });
    expect(list.map((s) => s.key)).toEqual(keys);
    const ding = list.find((s) => s.key === "ding-2");
    expect(ding?.choice).toBe("best");
    expect(ding?.family).toBe("ding");
    expect(ding?.moment).toBe(MEME_FAMILIES.ding);
    expect(ding?.level).toBe(memeLevel("ding-2"));
    expect(list.find((s) => s.key === "ding-1")?.choice).toBe("ok");
    expect(list.find((s) => s.key === "bruh-1")?.note).toBe(
      MEME_SOURCE_NOTES["bruh-1"],
    );
    expect(ding?.note).toBeNull();
    expect(ding?.defaultFor).toBeNull();
  });

  test("a file path is only ever a table key's own file", () => {
    expect(soundFile("boom-1")).toBe(join(MEME_DIR, "boom-1.mp3"));
    expect(soundFile("../../etc/passwd")).toBeNull();
    expect(soundFile("boom-1/../../x")).toBeNull();
    expect(soundFile(null)).toBeNull();
  });

  test("the direct step names each event with a disliked sound", () => {
    const edl = {
      events: [
        { ply: 3, kind: "sound", sound: "boom-1" },
        { ply: 4, kind: "zoom", sound: "oof-1" },
        { ply: 5, kind: "laugh" },
      ],
    };
    expect(dislikedSoundNotes(edl, ["oof-1"])).toEqual([
      "ply 4 uses disliked oof-1: Nil's preference, allowed",
    ]);
  });

  test("the direct step names a VS or finish sound Nil disliked, the default too", () => {
    const edl = { vsSound: "boom-1", finishSound: "shotgun-2", events: [] };
    expect(dislikedSoundNotes(edl, ["shotgun-2"])).toEqual([
      "finishSound uses disliked shotgun-2: Nil's preference, allowed",
    ]);
  });
});

describe("a sound on the last move (the capture)", () => {
  test("a warning, not a refusal, when no event on the last move has a sound", () => {
    const warning =
      "WARNING: no sound lands on the last move (ply 40): give it a lead zoom with its sound, or a sound event";
    // 41 moves: the last is ply 40. A sound on ply 39 does not count, and
    // neither does a sound-less event on ply 40.
    expect(
      lastMoveSoundNotes(
        {
          finishSound: "win-1",
          events: [
            { ply: 39, kind: "sound", sound: "boom-1" },
            { ply: 40, kind: "laugh" },
          ],
        },
        41,
      ),
    ).toEqual([warning]);
    // The ending's caption bar opens on the impact, after the capture: its
    // sound does not count.
    expect(
      lastMoveSoundNotes(
        {
          events: [
            {
              ply: 40,
              kind: "overlay",
              form: "bar",
              asset: "ending-caption",
              text: "gg",
              sound: "boom-2",
            },
          ],
        },
        41,
      ),
    ).toEqual([warning]);
    for (const ev of [
      { ply: 40, kind: "zoom", lead: true, sound: "seeya-3" },
      { ply: 40, kind: "sound", sound: "boom-1" },
      { ply: 40, kind: "overlay", form: "clip", sound: "ooh-1" },
      { ply: 40, kind: "freeze", sound: "scratch-1" },
    ]) {
      expect(lastMoveSoundNotes({ events: [ev] }, 41)).toEqual([]);
    }
  });
});

describe("sound repeats across videos (Nil, CASES C33)", () => {
  const made = (
    id: string,
    finishedAt: string,
    sounds: string[],
    state = "approved",
    // The vets of a finished item: [the vetted video, its verdict].
    vets: [string, string][] = [],
  ) => ({
    id,
    state,
    render: { finishedAt, video: { sha256: `${id}-video` } },
    vets: vets.map(([videoSha256, verdict]) => ({ videoSha256, verdict })),
    edl: {
      doc: {
        finishSound: "trombone-1",
        events: sounds.map((sound, ply) => ({ ply, kind: "sound", sound })),
      },
    },
  });
  const items = [
    made("v-1", "2026-10-31T10:00:00Z", ["boom-3", "laugh-2"]),
    made("v-2", "2026-10-31T11:00:00Z", ["boom-3", "airhorn-1"], "posted"),
    // Finished and vetted, with no copy block yet: made (a826774b).
    made("v-3", "2026-10-31T12:00:00Z", ["boom-3", "ooh-1"], "finished", [
      ["v-3-video", "pass"],
    ]),
    made("v-4", "2026-10-31T13:00:00Z", ["scared-1"], "draft"),
    made("v-5", "2026-10-31T14:00:00Z", ["airhorn-1"]),
    made("v-6", "2026-10-31T15:00:00Z", ["scared-1"], "discarded"),
    // Finished, but its vet failed, or passed an earlier video: not made.
    made("v-7", "2026-10-31T16:00:00Z", ["scared-1"], "finished", [
      ["v-7-video", "fail"],
    ]),
    made("v-8", "2026-10-31T17:00:00Z", ["scared-1"], "finished", [
      ["v-8-old-video", "pass"],
    ]),
  ];
  const list = (sounds: string[]) => ({
    events: sounds.map((sound) => ({ sound })),
  });

  test("the last 4 made, newest first: vetted, approved or posted, not the item itself", () => {
    expect(recentVideos(items, "v-5").map((r) => r.id)).toEqual([
      "v-3",
      "v-2",
      "v-1",
    ]);
    expect(recentVideos(items, "v-9").map((r) => r.id)).toEqual([
      "v-5",
      "v-3",
      "v-2",
      "v-1",
    ]);
    // The linted item never counts, even vetted.
    expect(recentVideos(items, "v-3").map((r) => r.id)).toEqual([
      "v-5",
      "v-2",
      "v-1",
    ]);
  });

  test("a sound in 2 of the last 3 warns; laugh-2 or scared-1 warns in any of the last 2; the VS sound never", () => {
    const recent = recentVideos(items, "v-9");
    const notes = repeatedMemeNotes(
      list(["airhorn-1", "ooh-1", "trombone-1", "laugh-2"]),
      recent,
    );
    expect(notes).toEqual([
      "WARNING: airhorn-1 is also in 2 of the last 3 videos (v-5; v-2): Nil hears the repeat (C33); pick another sound",
      // The finish of all of them.
      "WARNING: trombone-1 is also in 3 of the last 3 videos (v-5; v-3; v-2): Nil hears the repeat (C33); pick another sound",
    ]);
    // boom-3 in v-3 and v-2 (2 of the last 3).
    expect(repeatedMemeNotes(list(["boom-3"]), recent)[0]).toContain(
      "boom-3 is also in 2 of the last 3 videos (v-3; v-2)",
    );
    // laugh-2 only in v-1: older than the last 2, so no warning above;
    // with v-1 among the last 2, it warns.
    const older = recentVideos(items.slice(0, 2), "v-9");
    expect(repeatedMemeNotes(list(["laugh-2"]), older)).toEqual([
      "WARNING: laugh-2 goes in at most 1 video of any 3 in a row, and it is in 1 of the last 2 (v-1): Nil hears the repeat (C33); pick another sound",
    ]);
  });

  describe("the rare memes: at most 1 video of any 5 in a row (C41)", () => {
    const ends = (id: string, hour: number, doc: object) => ({
      ...made(id, `2026-12-20T${hour}:00:00Z`, []),
      edl: { doc: { finishSound: "horn-1", events: [], ...doc } },
    });
    const plain = [11, 12, 13].map((h) => ends(`r-${h}`, h, { ending: "gg" }));
    /** The 4 videos before the next one: `doc` is the oldest. */
    const after = (doc: object) =>
      recentVideos([ends("r-10", 10, doc), ...plain], null);
    const next = (more: object) => ({
      finishSound: "violin-1",
      events: [],
      ...more,
    });
    const replay = next({ ending: "replay" });
    const flashback = next({
      events: [{ kind: "flashback", sound: "rewind-1" }],
    });
    const eternity = next({
      events: [
        { kind: "overlay", asset: "eternity-later", sound: "eternity-1" },
      ],
    });
    const math = next({ events: [{ kind: "overlay", asset: "gs-math" }] });
    const said = (mine: string, its: string) => [
      `WARNING: ${mine}: at most 1 video of any 5 in a row, and it is in 1 of the last 4 (r-10 with ${its}): Nil: "don't overuse" (C41); take another meme or ending`,
    ];

    test("one warning for a picture and its sound; a replay ending's rewind counts as a flashback's", () => {
      expect(repeatedMemeNotes(eternity, after(eternity))).toEqual(
        said("eternity-1 + eternity-later", "eternity-1 + eternity-later"),
      );
      expect(repeatedMemeNotes(math, after(math))).toEqual(
        said("gs-math", "gs-math"),
      );
      expect(repeatedMemeNotes(replay, after(flashback))).toEqual(
        said("rewind-1", "rewind-1 + flashback"),
      );
      expect(repeatedMemeNotes(flashback, after(replay))).toEqual(
        said("rewind-1 + flashback", "rewind-1"),
      );
      expect(repeatedMemeNotes(math, after(eternity))).toEqual([]);
      expect(windowLines(after(eternity)).at(-1)).toBe(
        "OUT, sounds: horn-1 eternity-1; pictures: eternity-later",
      );
    });

    test("free again one video later, and never for a puzzle's rewind", () => {
      for (const doc of [replay, flashback, eternity, math]) {
        const later = recentVideos(
          [ends("r-10", 10, doc), ...plain, ends("r-14", 14, { ending: "gg" })],
          null,
        );
        expect(repeatedMemeNotes(doc, later)).toEqual([]);
      }
      const puzzled = after({ ending: "gg", puzzle: { ply: 3 } });
      expect(repeatedMemeNotes(replay, puzzled)).toEqual([]);
    });

    test("every rare sound and picture is in its table", () => {
      for (const { sounds, pictures } of RARE_MEMES) {
        for (const key of sounds)
          expect(Object.keys(MEME_SOUNDS)).toContain(key);
        for (const key of pictures.filter((k) => k !== "flashback")) {
          expect(Object.keys(OVERLAYS)).toContain(key);
        }
      }
    });
  });

  test("the pictures too: 2 of the last 3, or a one-in-three one in the last 2; the bars and the resign flag never", () => {
    const shows = (
      id: string,
      hour: number,
      assets: string[],
      emoji: string,
      finishSound: string,
    ) => ({
      ...made(id, `2026-12-20T${hour}:00:00Z`, []),
      edl: {
        doc: {
          finishSound,
          events: [
            ...assets.map((asset) => ({ kind: "overlay", asset })),
            { kind: "react", emoji },
          ],
        },
      },
    });
    const bars = ["ending-caption", "capture-loading", "resign-flag"];
    const recent = recentVideos(
      [
        shows(
          "p-1",
          10,
          ["wasted", "gs-squidward-bm", ...bars],
          "skull",
          "horn-1",
        ),
        shows("p-2", 11, ["wasted", ...bars], "eyes", "violin-1"),
        shows("p-3", 12, ["reactor-shock", ...bars], "skull", "trombone-1"),
      ],
      null,
    );
    const next = shows(
      "p-4",
      13,
      ["wasted", "reactor-shock", "gs-squidward-bm", "gs-math", ...bars],
      "skull",
      "shotgun-2",
    ).edl.doc;
    const said = repeatedMemeNotes(next, recent).map(
      (n) => n.split(": take")[0],
    );
    expect(said).toEqual([
      "WARNING: the picture wasted is also in 2 of the last 3 videos (p-2; p-1)",
      "WARNING: the picture reactor-shock goes in at most 1 video of any 3 in a row, and it is in 1 of the last 2 (p-3)",
      "WARNING: the picture skull emoji is also in 2 of the last 3 videos (p-3; p-1)",
    ]);
    // What the director reads before the script: the same rule.
    expect(windowLines(recent)).toEqual([
      "p-3: none; finish trombone-1 / reactor-shock skull emoji",
      "p-2: none; finish violin-1 / wasted eyes emoji",
      "p-1: none; finish horn-1 / wasted gs-squidward-bm skull emoji",
      "OUT, sounds: none; pictures: reactor-shock skull emoji wasted",
    ]);
  });
});

describe("the finish and the one-sound pairs in the window", () => {
  const video = (id: string, sounds: string[], finish: string) => ({
    id,
    sounds,
    pictures: [],
    finish,
  });
  const out = (recent: ReturnType<typeof video>[]) =>
    windowLines(recent)
      .at(-1)
      ?.replace(/^OUT, sounds: (.*); pictures: none$/, "$1");
  const say = (finishSound: string, recent: ReturnType<typeof video>[]) =>
    repeatedMemeNotes({ finishSound, events: [] }, recent).map(
      (n) => n.split(": Nil hears")[0],
    );

  test("a finish sound counts, also with the same sound on an event", () => {
    const recent = [
      video("v-3", [], "violin-1"),
      video("v-2", ["violin-1"], "horn-1"),
      video("v-1", [], "shotgun-2"),
    ];
    // violin-2 is the same joke (ONE_SOUND_PAIRS).
    expect(out(recent)).toBe("violin-1 violin-2");
    expect(say("violin-1", recent)).toEqual([
      "WARNING: violin-1 is also in 2 of the last 3 videos (v-3; v-2)",
    ]);
    expect(say("horn-1", recent)).toEqual([]);
  });

  test("the two knocks count as one sound", () => {
    const recent = [
      video("v-3", ["knock-1"], "horn-1"),
      video("v-2", [], "shotgun-2"),
      video("v-1", ["knock-2"], "gameover-1"),
    ];
    expect(out(recent)).toBe("knock-1 knock-2");
  });

  test("the three yoshis count as one sound, each with each", () => {
    for (const [a, b] of [
      ["yoshi-1", "yoshi-2"],
      ["yoshi-1", "yoshi-3"],
      ["yoshi-2", "yoshi-3"],
    ]) {
      const recent = [
        video("v-3", [a], "horn-1"),
        video("v-2", [], "shotgun-2"),
        video("v-1", [b], "gameover-1"),
      ];
      expect(out(recent)?.split(" ").sort()).toEqual([
        "yoshi-1",
        "yoshi-2",
        "yoshi-3",
      ]);
    }
  });

  test("the two crowd gasps count as one sound", () => {
    const recent = [
      video("v-3", ["ooh-1"], "horn-1"),
      video("v-2", ["ooh-3"], "violin-1"),
      video("v-1", [], "shotgun-2"),
    ];
    expect(out(recent)).toBe("ooh-1 ooh-3");
    expect(
      repeatedMemeNotes(
        { finishSound: "trombone-1", events: [{ sound: "ooh-3" }] },
        recent,
      ),
    ).toEqual([
      "WARNING: ooh-3 is also in 2 of the last 3 videos (v-3 with ooh-1, one sound with it; v-2): Nil hears the repeat (C33); pick another sound",
    ]);
  });

  test("two trombones put trumpetcry-1 out, and not each other", () => {
    const recent = [
      video("v-3", [], "trombone-1"),
      video("v-2", [], "trombone-2"),
      video("v-1", [], "horn-1"),
    ];
    // trumpetcry-1 is in none of the 3, and still out.
    expect(out(recent)).toBe("trumpetcry-1");
    expect(say("trombone-3", recent)).toEqual([]);
    expect(say("trumpetcry-1", recent)).toEqual([
      "WARNING: trumpetcry-1 is also in 2 of the last 3 videos (v-3 with trombone-1, one sound with it; v-2 with trombone-2, one sound with it)",
    ]);
    // A trombone after a trumpet and another trombone: only the trumpet
    // counts with it.
    const mixed = [
      video("v-3", [], "trumpetcry-1"),
      video("v-2", [], "trombone-1"),
      video("v-1", [], "horn-1"),
    ];
    expect(say("trombone-2", mixed)).toEqual([]);
    expect(out(mixed)).toBe("trumpetcry-1 trombone-1");
  });

  test("every sound of a pair is in the table", () => {
    for (const key of ONE_SOUND_PAIRS.flat()) {
      expect(Object.keys(MEME_SOUNDS)).toContain(key);
    }
  });
});

describe("claim risk", () => {
  test("only the notes that say high claim risk count, and the list shows it", () => {
    const risky = Object.keys(MEME_SOUNDS).filter((k) => claimRisk(k));
    expect(risky.sort()).toEqual([
      "alert-1",
      "bell-1",
      "bell-2",
      "eternity-1",
      "fail-1",
      "horn-1",
      "laugh-1",
      "pointing-1",
      "pointing-2",
      "reveal-1",
      "shotgun-1",
      "shotgun-4",
      "violin-1",
      "win-2",
      "wow-1",
      "wow-2",
      "yoshi-1",
      "yoshi-2",
      "yoshi-3",
    ]);
    expect(claimRisk("shotgun-1")).toBe(MEME_SOURCE_NOTES["shotgun-1"]);
    expect(claimRisk("boom-2")).toBeNull();
    expect(claimRisk("toString")).toBeNull();
    expect(claimRisk(undefined)).toBeNull();
    // The level is Nil's taste and stays as it is.
    const list = soundList({ "laugh-1": { choice: "best", at: "x" } });
    const laugh = list.find((s) => s.key === "laugh-1");
    expect([laugh?.choice, laugh?.claimRisk]).toEqual(["best", true]);
    expect(list.find((s) => s.key === "laugh-2")?.claimRisk).toBe(false);
  });

  test("a use is refused unless accepted on purpose, then it is a note", () => {
    const edl = {
      vsSound: "shotgun-1",
      finishSound: "shotgun-2",
      events: [
        { ply: 3, kind: "sound", sound: "laugh-1" },
        { ply: 5, kind: "laugh" },
      ],
    };
    expect(claimRiskLines(edl, [])).toEqual({
      problems: [
        "vsSound: shotgun-1: high claim risk: names Fortnite (Epic Games); name another sound (crew.mjs sounds)",
        "ply 3: laugh-1: high claim risk: a clip of The Simpsons; name another sound (crew.mjs sounds)",
      ],
      notes: [],
    });
    expect(claimRiskLines(edl, ["laugh-1", "win-2"])).toEqual({
      problems: [
        "vsSound: shotgun-1: high claim risk: names Fortnite (Epic Games); name another sound (crew.mjs sounds)",
        "claimRiskOk names win-2, but the list does not use it",
      ],
      notes: [
        "ply 3 uses laugh-1 on purpose: high claim risk: a clip of The Simpsons",
      ],
    });
  });
});

describe("the page's routes", () => {
  test("list, choose and refuse through the app", async () => {
    const dir = tempDir();
    const daily = stopLater(createDaily({ dataDir: dir, env: {} }));
    const server: Server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      void daily.handle(req, res, url).then((done) => {
        if (!done) res.writeHead(404).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const page = await fetch(`${base}/daily/sounds`);
      expect(page.status).toBe(200);
      expect(await page.text()).not.toContain("innerHTML");

      const post = (body: unknown) =>
        fetch(`${base}/api/daily/sounds`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      expect((await post({ key: "sting-2", choice: "best" })).status).toBe(200);
      expect((await post({ key: "nope-1", choice: "best" })).status).toBe(409);
      // A missing choice is refused, not read as a clear.
      expect((await post({ key: "sting-2" })).status).toBe(409);
      const list = (await (await fetch(`${base}/api/daily/sounds`)).json()) as {
        key: string;
        choice: string;
      }[];
      expect(list.find((s) => s.key === "sting-2")?.choice).toBe("best");
      expect(
        JSON.parse(readFileSync(join(dir, "daily/sound-picks.json"), "utf8")),
      ).toHaveProperty("sting-2");

      const missing = await fetch(
        `${base}/api/daily/sounds/file?key=${encodeURIComponent("../x")}`,
      );
      expect(missing.status).toBe(404);
    } finally {
      server.close();
      daily.stop();
    }
  });
});
