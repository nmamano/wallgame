import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  checkEdlAgainstGame,
  dailySeatColors,
  dailySideNames,
  dailySeatNames,
  DEFAULT_FREEZE_HOLD_SECONDS,
  DEFAULT_PATH_HOLD_SECONDS,
  DEFAULT_SLOT_SOUNDS,
  edlSoundUses,
  DEFAULT_TRAP_TEXT,
  DEFAULT_ZOOM_SCALE,
  fastForwardTag,
  FRAME,
  parsePlyWindow,
  pawnMovesOf,
  BOARD_AREA,
  BUTTONS_ZONE,
  LOOK,
  SAFE_AREA,
  STRIP_AREA,
  TEXT_AREA,
  areaOf,
  underButtons,
  validateEdl,
  eventSoundKeys,
  seatCats,
  skinsKey,
} from "./edl.mjs";
import { OVERLAYS } from "./overlays.mjs";
import { memeFamily } from "./meme-sounds.mjs";
import { goalSentenceFor } from "../../shared/domain/variant-rules";
import { pawnCell } from "../../shared/domain/pawns";
import { cellToStandardNotation } from "../../shared/domain/standard-notation";
import type { CustomSetupStandardInitialState } from "../../shared/domain/game-types";
import { replayDistances } from "./race-replay.ts";

const base = {
  version: 1,
  gameId: "eeFSMEmL",
  caption: "the bot was 97% winning 💀",
  ending: "replay",
};

// edl.mjs is plain JS, so tsc widens `ok` to boolean and cannot narrow on
// it. The test narrows on `edl` itself and fails with the validator's errors.
/**
 * The list validateEdl makes of `raw`, and a check that the list passes
 * again unchanged: the app writes this normalized copy for the 4090, and
 * the renderer validates it once more (2026-10-28: an overlay's
 * "seconds": null was refused there, and the first render on the release
 * failed).
 */
const accept = (raw: object) => {
  const r = validateEdl(raw);
  if (!r.edl) throw new Error((r.errors ?? []).join("; "));
  const again = validateEdl(JSON.parse(JSON.stringify(r.edl)));
  if (!again.edl) {
    throw new Error(
      `its own normalized copy is refused: ${(again.errors ?? []).join("; ")}`,
    );
  }
  expect(again.edl).toEqual(r.edl);
  return r.edl;
};

describe("validateEdl", () => {
  test("fills the defaults of a minimal EDL", () => {
    const edl = accept({
      ...base,
      events: [{ ply: 15, kind: "zoom", frame: ["^h4", "g4"] }],
    });
    expect(edl.pace).toEqual([]);
    expect(edl.events[0]).toMatchObject({ scale: DEFAULT_ZOOM_SCALE });
  });

  test("counts an emoji as one character, and holds the caption to 6 words and 32", () => {
    expect(validateEdl(base).ok).toBe(true);
    const seven = validateEdl({ ...base, caption: "a b c d e f g" });
    expect(seven.ok).toBe(false);
    const long = validateEdl({
      ...base,
      caption: "unbelievably extraordinarily long caption",
    });
    expect(long.ok).toBe(false);
    expect(validateEdl({ ...base, caption: "two\nlines" }).ok).toBe(false);
  });

  test("requires the ending and rejects unknown fields and sounds", () => {
    expect(validateEdl({ ...base, ending: undefined }).ok).toBe(false);
    expect(validateEdl({ ...base, swings: [] }).ok).toBe(false);
    const r = validateEdl({
      ...base,
      events: [{ ply: 3, kind: "sound", sound: "airhorn-9" }],
    });
    expect(r.ok).toBe(false);
    expect(
      validateEdl({
        ...base,
        events: [{ ply: 3, kind: "scared", cell: "g4", colour: "red" }],
      }).ok,
    ).toBe(false);
  });

  test("rejects overlapping pace ranges", () => {
    const r = validateEdl({
      ...base,
      pace: [
        { fromPly: 0, toPly: 5, secondsPerMove: 0.6 },
        { fromPly: 5, toPly: 8, secondsPerMove: 1.2 },
      ],
    });
    expect(r.ok).toBe(false);
  });

  test("a ply holds up to 6 s, for a long line or sound that must finish on it", () => {
    const pace = (secondsPerMove: number) =>
      validateEdl({
        ...base,
        pace: [{ fromPly: 2, toPly: 2, secondsPerMove }],
      });
    expect(pace(6).ok).toBe(true);
    expect(pace(6.1).errors).toEqual([
      "pace[0]: secondsPerMove must be 0.2..6",
    ]);
  });
});

describe("the moment kinds", () => {
  test("accept each kind with its fields, sound optional, and fill the defaults", () => {
    const edl = accept({
      ...base,
      events: [
        { ply: 1, kind: "blunder", cell: "g4", sound: "scared-2" },
        { ply: 2, kind: "brilliant", cell: "e6" },
        { ply: 3, kind: "trap", walls: ["^h4", ">g4"] },
        { ply: 4, kind: "race" },
        { ply: 9, kind: "freeze" },
        { ply: 10, kind: "react", cell: "a1", emoji: "moai" },
      ],
    });
    expect(edl.events[2]).toMatchObject({ text: DEFAULT_TRAP_TEXT });
    expect(edl.events[4]).toMatchObject({
      holdSeconds: DEFAULT_FREEZE_HOLD_SECONDS,
    });
  });

  test("refuse a field of another kind, a missing cell, and an unknown emoji", () => {
    const one = (ev: object) => validateEdl({ ...base, events: [ev] }).ok;
    expect(one({ ply: 1, kind: "blunder", cell: "g4", emoji: "fire" })).toBe(
      false,
    );
    expect(one({ ply: 1, kind: "brilliant" })).toBe(false);
    expect(one({ ply: 1, kind: "react", cell: "g4", emoji: "poop" })).toBe(
      false,
    );
    expect(one({ ply: 1, kind: "react", cell: "g4" })).toBe(false);
    // The counter's numbers come from the game, never from the EDL.
    expect(one({ ply: 1, kind: "race", plies: 2 })).toBe(false);
    expect(one({ ply: 1, kind: "freeze", cell: "g4" })).toBe(false);
  });

  test("hold the trap to walls and a stamp word, the freeze to its range", () => {
    const one = (ev: object) => validateEdl({ ...base, events: [ev] }).ok;
    expect(one({ ply: 1, kind: "trap", walls: ["g4"] })).toBe(false);
    expect(one({ ply: 1, kind: "trap", walls: [] })).toBe(false);
    expect(one({ ply: 1, kind: "trap", walls: ["^g4"], text: "boxed" })).toBe(
      false,
    );
    expect(
      one({ ply: 1, kind: "trap", walls: ["^g4"], text: "BOXED IN" }),
    ).toBe(true);
    expect(one({ ply: 1, kind: "freeze", holdSeconds: 5 })).toBe(false);
  });

  test("a freeze may name what its push frames, as a zoom does", () => {
    const one = (ev: object) => validateEdl({ ...base, events: [ev] }).ok;
    const framed = accept({
      ...base,
      events: [{ ply: 1, kind: "freeze", frame: ["a1", ">c1", "f1"] }],
    });
    expect(framed.events[0]).toMatchObject({ frame: ["a1", ">c1", "f1"] });
    const plain = accept({ ...base, events: [{ ply: 1, kind: "freeze" }] });
    expect(plain.events[0]).toMatchObject({ frame: null });
    expect(one({ ply: 1, kind: "freeze", frame: [] })).toBe(false);
    expect(one({ ply: 1, kind: "freeze", frame: ["a9x"] })).toBe(false);
    expect(one({ ply: 1, kind: "freeze", frame: "a1" })).toBe(false);
  });

  test("an explain names its hunter and the script's facts, and is its ply's only explanation", () => {
    const explain = {
      ply: 12,
      kind: "explain",
      hunter: "blue",
      label: "detour",
      expect: { walls: ["^a1", "^b1"], before: 2, after: 16 },
    };
    const edl = accept({
      ...base,
      events: [explain, { ply: 12, kind: "zoom", frame: ["^a1", "b1"] }],
    });
    expect(edl.events[0]).toMatchObject({ hunter: "blue", label: "detour" });
    expect(
      accept({ ...base, events: [{ ply: 12, kind: "explain" }] }).events[0],
    ).toMatchObject({ hunter: null, label: null, expect: null });
    const errors = (ev: object) =>
      (validateEdl({ ...base, events: [ev] }).errors ?? []) as string[];
    expect(errors({ ...explain, hunter: "green" })).toContain(
      'events[0]: hunter must be "red" or "blue"',
    );
    expect(errors({ ...explain, label: "Near Catch" })).toContain(
      "events[0]: label must be a kebab-case word (near-catch)",
    );
    expect(errors({ ...explain, expect: { walls: ["a1"] } })).toContain(
      "events[0]: expect.walls must list walls (^h4, >h4)",
    );
    expect(errors({ ...explain, expect: { before: 2.5 } })).toContain(
      "events[0]: expect.before must be a whole number of steps",
    );
    expect(errors({ ...explain, expect: { steps: 2 } }).length).toBe(1);
    for (const [other, said] of [
      [{ ply: 12, kind: "freeze" }, "a freeze"],
      [{ ply: 12, kind: "path", cell: "b1" }, "a path"],
      [{ ply: 12, kind: "zoom", frame: ["b1"], lead: true }, "a lead zoom"],
      [{ ply: 12, kind: "explain" }, "another explain"],
    ] as const) {
      expect(
        validateEdl({ ...base, events: [explain, other] }).errors,
      ).toContain(
        `ply 12 has an explain and ${said}; the explain is the ply's explanation, so use it alone`,
      );
    }
  });

  test("soundDelay starts an event's sound later: only with a sound, never on a knock, within its limits", () => {
    const delayed = accept({
      ...base,
      events: [
        { ply: 11, kind: "sound", sound: "tremolo-1", soundDelay: 0.85 },
      ],
    });
    expect(delayed.events[0]).toMatchObject({ soundDelay: 0.85 });
    // A list without one stores no field: the same bytes as before.
    expect(
      "soundDelay" in
        accept({ ...base, events: [{ ply: 3, kind: "sound", sound: "oof-2" }] })
          .events[0],
    ).toBe(false);
    const errors = (ev: object) =>
      (validateEdl({ ...base, events: [ev] }).errors ?? []) as string[];
    expect(errors({ ply: 3, kind: "race", soundDelay: 0.5 })).toContain(
      "events[0]: soundDelay needs a sound",
    );
    expect(
      errors({
        ply: 3,
        kind: "knock",
        wall: ">f4",
        sound: "knock-1",
        soundDelay: 0.5,
      }),
    ).toContain(
      "events[0]: a knock's sound keeps time with the cat's taps: no soundDelay",
    );
    const zoom = (over: object) => ({
      ply: 3,
      kind: "zoom",
      frame: ["g4"],
      lead: true,
      sound: "gulp-1",
      ...over,
    });
    const range =
      "events[0]: soundDelay must be 0.05..3 seconds (on a lead zoom also -0.5..-0.05: before the landing)";
    // Only a lead zoom shows something before the landing.
    expect(errors(zoom({ soundDelay: -0.2 }))).toEqual([]);
    for (const bad of [
      { ply: 3, kind: "sound", sound: "oof-2", soundDelay: 0 },
      { ply: 3, kind: "sound", sound: "oof-2", soundDelay: 3.5 },
      { ply: 3, kind: "sound", sound: "oof-2", soundDelay: "1" },
      { ply: 3, kind: "sound", sound: "oof-2", soundDelay: -0.2 },
      zoom({ lead: false, soundDelay: -0.2 }),
      zoom({ soundDelay: -0.6 }),
      zoom({ soundDelay: 0 }),
    ]) {
      expect(errors(bad)).toContain(range);
    }
  });

  test("soundSeconds ends an event's sound: only with a sound, not on a knock or a flashback, within its limits", () => {
    const rec = {
      ply: 3,
      kind: "overlay",
      form: "cover",
      asset: "rec-frame",
      sound: "clang-1",
    };
    const errors = (ev: object) =>
      (validateEdl({ ...base, events: [ev] }).errors ?? []) as string[];
    expect(
      accept({ ...base, events: [{ ...rec, soundSeconds: 1.2 }] }).events[0],
    ).toMatchObject({ soundSeconds: 1.2 });
    expect("soundSeconds" in accept({ ...base, events: [rec] }).events[0]).toBe(
      false,
    );
    for (const soundSeconds of [0.3, 5.1, "1"]) {
      expect(errors({ ...rec, soundSeconds })).toContain(
        "events[0]: soundSeconds must be 0.4..5",
      );
    }
    expect(errors({ ply: 3, kind: "race", soundSeconds: 1 })).toContain(
      "events[0]: soundSeconds needs a sound",
    );
    for (const ev of [
      { kind: "knock", wall: ">f4", sound: "knock-1" },
      { kind: "flashback", toPly: 1, wall: "^h4", sound: "rewind-1" },
    ]) {
      expect(errors({ ply: 3, ...ev, soundSeconds: 1 })).toContain(
        `events[0]: a ${ev.kind}'s sound keeps time with its picture: no soundSeconds`,
      );
    }
  });

  test("a callback explain names an old wall and expects its two walks; a plant names a wall", () => {
    const callback = {
      ply: 37,
      kind: "explain",
      hunter: "red",
      callback: { wall: ">b2" },
      expect: { without: 1, with: 5 },
    };
    expect(accept({ ...base, events: [callback] }).events[0]).toMatchObject({
      callback: { wall: ">b2" },
      expect: { without: 1, with: 5 },
    });
    // A plain explain stores no callback field: the same bytes as before.
    expect(
      "callback" in
        accept({ ...base, events: [{ ply: 3, kind: "explain" }] }).events[0],
    ).toBe(false);
    const errors = (ev: object) =>
      (validateEdl({ ...base, events: [ev] }).errors ?? []) as string[];
    expect(errors({ ...callback, callback: { wall: "b2" } })).toContain(
      "events[0]: callback must be { wall } (^h4, >h4)",
    );
    expect(
      errors({ ...callback, callback: { wall: ">b2", ply: 7 } }),
    ).toContain('events[0].callback: unknown field "ply"');
    expect(errors({ ...callback, expect: { before: 1 } })).toContain(
      'events[0].expect: unknown field "before"',
    );
    expect(errors({ ...callback, expect: { with: 1.5 } })).toContain(
      "events[0]: expect.with must be a whole number of steps",
    );
    expect(
      accept({ ...base, events: [{ ply: 7, kind: "plant", wall: ">b2" }] })
        .events[0],
    ).toMatchObject({ wall: ">b2" });
    expect(errors({ ply: 7, kind: "plant", wall: "b2" })).toContain(
      "events[0]: wall must be a wall (^h4, >h4)",
    );
    const glow = { ply: 7, kind: "plant", wall: ">b2", holdSeconds: 3.4 };
    expect(accept({ ...base, events: [glow] }).events[0]).toMatchObject(glow);
    expect(errors({ ...glow, holdSeconds: 0.5 })).toContain(
      "events[0]: holdSeconds must be 0.8..4",
    );
  });

  test("a knock names a wall and takes a knock sound, and a knock sound plays only on a knock (C31/C32)", () => {
    const knock = { ply: 23, kind: "knock", wall: "^b3", sound: "knock-1" };
    expect(accept({ ...base, events: [knock] }).events[0]).toMatchObject({
      wall: "^b3",
      sound: "knock-1",
    });
    const errors = (raw: object) =>
      (validateEdl({ ...base, ...raw }).errors ?? []) as string[];
    const needs =
      "events[0]: a knock needs a knock sound (knock-1, knock-2): the cat taps on its knocks";
    const silent = { ply: 23, kind: "knock", wall: "^b3" };
    expect(errors({ events: [silent] })).toContain(needs);
    expect(errors({ events: [{ ...knock, sound: "bonk-1" }] })).toContain(
      needs,
    );
    expect(errors({ events: [{ ...knock, wall: "b3" }] })).toContain(
      "events[0]: wall must be a wall (^h4, >h4)",
    );
    expect(
      errors({ events: [{ ply: 23, kind: "sound", sound: "knock-1" }] }),
    ).toContain(
      "events[0]: knock-1 plays only on a knock event, with the cat's taps (C31/C32); a sound takes no knock",
    );
    expect(errors({ finishSound: "knock-1" })).toContain(
      "finishSound knock-1: a knock sound plays only on a knock event, with the cat's taps (C31/C32)",
    );
  });

  test("an explain's build-up zoom, and overlays timed inside the explain (Nil, 2026-11-01)", () => {
    const explain = { ply: 12, kind: "explain", hunter: "blue" };
    const fire = {
      ply: 12,
      kind: "overlay",
      form: "cover",
      asset: "gs-fire",
      sound: "boom-4",
      at: "land",
    };
    const shock = {
      ply: 12,
      kind: "overlay",
      form: "clip",
      asset: "reactor-shock",
      seat: "blue",
      at: "walk",
    };
    const edl = accept({
      ...base,
      events: [{ ...explain, buildUp: { frame: ["b3", "^b3"] } }, fire, shock],
    });
    expect(edl.events[0]).toMatchObject({
      buildUp: { frame: ["b3", "^b3"], seconds: 1, scale: 1.5 },
    });
    expect(edl.events.slice(1).map((e: { at?: string }) => e.at)).toEqual([
      "land",
      "walk",
    ]);
    // Absent, a list stores no buildUp and no at: the same bytes as before.
    const plain = accept({ ...base, events: [explain] }).events[0] as object;
    expect("buildUp" in plain).toBe(false);
    const errors = (events: object[]) =>
      (validateEdl({ ...base, events }).errors ?? []) as string[];
    expect(
      errors([{ ...explain, buildUp: { frame: ["b3"], seconds: 3 } }]),
    ).toContain("events[0]: buildUp.seconds must be 0.5..2");
    expect(errors([{ ...explain, buildUp: { frame: [] } }])).toContain(
      "events[0]: buildUp.frame must list 1..6 cells (g4) or walls (^h4, >h4)",
    );
    expect(
      errors([
        {
          ...explain,
          callback: { wall: ">b2" },
          buildUp: { frame: ["b3"] },
        },
      ]),
    ).toContain("events[0]: a callback has no buildUp (its move lands first)");
    expect(errors([{ ...shock, at: "later" }])).toContain(
      "events[0]: at must be one of build, land, walk, word (a step of its ply's explain, or its trap's word), got \"later\"",
    );
    expect(errors([shock])).toContain(
      "the reactor-shock overlay on ply 12 opens at its explain's new walk, but ply 12 has no explain",
    );
    expect(errors([explain, shock, { ...shock, seat: "red" }])).toContain(
      'ply 12 has two overlays at "walk"; one of each',
    );
  });

  test('a cover clip at "word" opens with the word of its ply\'s trap (Wall Game Director, 2026-12-28)', () => {
    const trap = { ply: 12, kind: "trap", walls: [">b2"], text: "COOKED" };
    const fire = {
      ply: 12,
      kind: "overlay",
      form: "cover",
      asset: "gs-fire",
      at: "word",
    };
    const edl = accept({ ...base, events: [trap, fire] });
    expect(edl.events[1]).toMatchObject({ at: "word", seconds: 1.5 });
    const errors = (events: object[]) =>
      (validateEdl({ ...base, events }).errors ?? []) as string[];
    expect(errors([fire])).toContain(
      "the gs-fire overlay on ply 12 opens with its trap's word, but ply 12 has no trap",
    );
    // A cut-out in a corner could stand under the word.
    const shock = { ...fire, form: "clip", asset: "reactor-shock" };
    expect(errors([trap, { ...shock, seat: "blue" }])).toContain(
      'events[1]: only a cover clip opens with a trap\'s word; reactor-shock opens after it, with no "at"',
    );
  });

  test('an overlay at "build" opens in the build-up, so its explain needs a buildUp (Wall Game Director, 2026-11-13)', () => {
    const explain = { ply: 12, kind: "explain", hunter: "blue" };
    const chalk = {
      ply: 12,
      kind: "overlay",
      form: "cover",
      asset: "gs-math",
      sound: "scratch-1",
      seconds: 1.5,
      at: "build",
    };
    const edl = accept({
      ...base,
      events: [{ ...explain, buildUp: { frame: ["h5"] } }, chalk],
    });
    expect(edl.events[1]).toMatchObject({ at: "build", seconds: 1.5 });
    const errors = (events: object[]) =>
      (validateEdl({ ...base, events }).errors ?? []) as string[];
    expect(errors([explain, chalk])).toContain(
      "the gs-math overlay on ply 12 opens at its explain's build-up, but that explain has no buildUp",
    );
    expect(errors([chalk])).toContain(
      "the gs-math overlay on ply 12 opens at its explain's build-up, but ply 12 has no explain",
    );
    expect(
      errors([
        { ...explain, buildUp: { frame: ["h5"] } },
        chalk,
        { ...chalk, asset: "gs-fire", seconds: undefined },
      ]),
    ).toContain('ply 12 has two overlays at "build"; one of each');
  });

  test("an evaluation strip lists one value a position, each -1..1, and is off when absent", () => {
    expect("evalStrip" in accept(base)).toBe(false);
    expect(accept({ ...base, evalStrip: [-0.3, 0.1, 1] }).evalStrip).toEqual([
      -0.3, 0.1, 1,
    ]);
    for (const bad of [[0.2], [0, 1.2], "0.1", [0, null]]) {
      expect(validateEdl({ ...base, evalStrip: bad }).errors).toContain(
        "evalStrip must list the game's evaluationsP1, one a position, each -1..1",
      );
    }
  });

  test("freeze a move once", () => {
    expect(
      validateEdl({
        ...base,
        events: [
          { ply: 4, kind: "freeze" },
          { ply: 4, kind: "freeze", holdSeconds: 0.5 },
        ],
      }).ok,
    ).toBe(false);
  });
});

/** An 8x8 start for the games below: each cat and mouse in a corner. */
const START_8 = {
  pawns: {
    p1: { cat: [0, 0], mouse: [7, 0] },
    p2: { cat: [0, 7], mouse: [7, 7] },
  },
  walls: [],
};

describe("the puzzle ending", () => {
  const puzzle = {
    ply: 1,
    n: 3,
    cta: "solve it: wallgame.io/go/3",
  };
  // The replay ending rewinds the board too (below).
  const gg = { ...base, ending: "gg" };
  test("never with the replay ending: one rewind a video", () => {
    expect(validateEdl({ ...base, ending: "replay", puzzle }).errors).toEqual([
      'a puzzle and the "replay" ending both rewind the board, and a video has one rewind: use ending "gg" or "ko", or drop the puzzle',
    ]);
    expect(
      validateEdl({ ...base, ending: "ko", puzzle }).errors,
    ).toBeUndefined();
  });
  test("takes { ply, n, cta } and keeps it as it is", () => {
    expect(accept({ ...gg, puzzle }).puzzle).toEqual(puzzle);
    // A list without one stores no field.
    expect("puzzle" in accept(base)).toBe(false);
  });

  test("refuses a call to action without its own link, a long one, and a line of its own", () => {
    const errors = (p: object): string[] =>
      (validateEdl({ ...gg, puzzle: { ...puzzle, ...p } }).errors ??
        []) as string[];
    expect(errors({ cta: "solve it: wallgame.io/go/31" })).toEqual([
      'puzzle.cta must name the puzzle\'s link, wallgame.io/go/3; got "solve it: wallgame.io/go/31"',
    ]);
    expect(errors({ cta: "solve it: wallgame.io/go" })[0]).toContain(
      "puzzle.cta must name the puzzle's link",
    );
    expect(errors({ cta: "solve this puzzle at wallgame.io/go/3" })).toEqual([
      "puzzle.cta has 37 characters; at most 30",
    ]);
    // The hold's line is the renderer's, from the side to move (Nil,
    // 2026-11-22, C80): a list cannot give one.
    expect(errors({ text: "find the win" })).toEqual([
      'puzzle: unknown field "text"',
    ]);
    expect(errors({ n: 0 })).toContain(
      "puzzle.n must be the puzzle's number, 1 or more",
    );
    expect(errors({ hint: "x" })).toEqual(['puzzle: unknown field "hint"']);
  });

  test("its ply comes before the last move", () => {
    const at = (ply: number) =>
      checkEdlAgainstGame(accept({ ...gg, puzzle: { ...puzzle, ply } }), {
        notations: ["Ce7", "Cf7", "^a4.^h4"],
        cols: 8,
        rows: 8,
        initialState: START_8,
      });
    expect(at(1)).toEqual([]);
    expect(at(2)).toEqual([
      "puzzle.ply 2 must be before the last move (2): the puzzle is the position before that ply's move",
    ]);
  });
});

describe("checkEdlAgainstGame", () => {
  const notations = ["Ce7", "Cf7", "^a4.^h4"];
  test("accepts a wall placed by that ply and rejects one placed later or never", () => {
    const ok = accept({
      ...base,
      events: [{ ply: 2, kind: "zoom", frame: ["^h4", "g4"] }],
    });
    expect(
      checkEdlAgainstGame(ok, {
        notations,
        cols: 8,
        rows: 8,
        initialState: START_8,
      }),
    ).toEqual([]);
    const early = accept({
      ...base,
      events: [{ ply: 1, kind: "zoom", frame: [">h4"] }],
    });
    expect(
      checkEdlAgainstGame(early, {
        notations,
        cols: 8,
        rows: 8,
        initialState: START_8,
      }),
    ).toHaveLength(1);
  });

  test("holds a trap's walls to the board by its ply, like a zoom's", () => {
    const trap = (ply: number) =>
      accept({ ...base, events: [{ ply, kind: "trap", walls: ["^h4"] }] });
    expect(
      checkEdlAgainstGame(trap(2), {
        notations,
        cols: 8,
        rows: 8,
        initialState: START_8,
      }),
    ).toEqual([]);
    expect(
      checkEdlAgainstGame(trap(1), {
        notations,
        cols: 8,
        rows: 8,
        initialState: START_8,
      }),
    ).toHaveLength(1);
  });

  test("a start wall of the setup is on the board from ply 0 (Kw8fr9S6's ^g4)", () => {
    // Kw8fr9S6's setup: ^g4 is the horizontal wall on g4's top ([4, 6] on
    // 8 rows), >b3 the vertical one on b3's right ([5, 1]).
    const setup = {
      ...START_8,
      walls: [
        { cell: [4, 6], orientation: "horizontal" },
        { cell: [5, 1], orientation: "vertical" },
      ],
    };
    const trap = accept({
      ...base,
      events: [{ ply: 0, kind: "trap", walls: ["^g4", ">b3"] }],
    });
    const game = { notations, cols: 8, rows: 8 };
    expect(checkEdlAgainstGame(trap, { ...game, initialState: setup })).toEqual(
      [],
    );
    // The same walls on a setup without them, and the other orientation.
    expect(
      checkEdlAgainstGame(trap, { ...game, initialState: START_8 }),
    ).toHaveLength(2);
    const turned = accept({
      ...base,
      events: [{ ply: 0, kind: "trap", walls: [">g4", "^b3"] }],
    });
    expect(
      checkEdlAgainstGame(turned, { ...game, initialState: setup }),
    ).toHaveLength(2);
  });

  test("a plant lights its own move's wall, a callback an earlier move's, and the strip has one value a position", () => {
    const check = (raw: object) =>
      checkEdlAgainstGame(accept({ ...base, ...raw }), {
        notations,
        cols: 8,
        rows: 8,
        initialState: START_8,
      });
    const plant = (ply: number) => ({
      events: [{ ply, kind: "plant", wall: "^h4" }],
    });
    expect(check(plant(2))).toEqual([]);
    // A knock's wall is on the board by its ply, whichever move placed it.
    const knock = (ply: number) => ({
      events: [{ ply, kind: "knock", wall: "^h4", sound: "knock-1" }],
    });
    expect(check(knock(2))).toEqual([]);
    expect(check(knock(1))).toEqual([
      "events[0]: wall ^h4 is not on the board by ply 1",
    ]);
    expect(check(plant(1))).toEqual([
      "events[0]: a plant lights its own move's wall, and ply 1 (Cf7) does not place ^h4",
    ]);
    const callback = (wall: string) => ({
      events: [{ ply: 2, kind: "explain", callback: { wall } }],
    });
    expect(check(callback("^h4"))).toEqual([
      "events[0]: a callback takes away a wall an earlier move placed, and no move before ply 2 places ^h4",
    ]);
    expect(check({ evalStrip: [0, 0.1, 0.2, 0.3] })).toEqual([]);
    expect(check({ evalStrip: [0, 0.1, 0.2] })).toEqual([
      "evalStrip lists 3 values, and the game's 3 moves have 4 positions",
    ]);
  });

  test("a flashback goes back to the move that built its wall: fields, its ply alone, its sounds", () => {
    const errorsOf = (raw: object): string[] =>
      (validateEdl(raw).errors as string[] | undefined) ?? [];
    const games = ["Ce7", "^h4", "Cf7", "Ce6"];
    // The replay ending rewinds the board too (below).
    const gg = { ...base, ending: "gg" };
    const check = (raw: object) =>
      checkEdlAgainstGame(accept({ ...gg, ...raw }), {
        notations: games,
        cols: 8,
        rows: 8,
        initialState: START_8,
      });
    const fb = (over: object = {}) => ({
      ply: 3,
      kind: "flashback",
      toPly: 1,
      wall: "^h4",
      sound: "rewind-1",
      forwardSound: "forward-1",
      nowSound: "clang-1",
      ...over,
    });
    expect(check({ events: [fb()] })).toEqual([]);
    expect(check({ events: [fb({ toPly: 0 })] })).toEqual([
      "events[0]: a flashback goes back to the move that built its wall, and ply 0 (Ce7) does not place ^h4",
    ]);
    expect(errorsOf({ ...gg, events: [fb({ toPly: 3 })] })).toEqual([
      "events[0]: toPly must be a ply before 3",
    ]);
    expect(errorsOf({ ...gg, events: [fb({ holdSeconds: 0.9 })] })).toEqual([]);
    for (const holdSeconds of [0.5, 2.1, "1"]) {
      expect(errorsOf({ ...gg, events: [fb({ holdSeconds })] })).toEqual([
        "events[0]: holdSeconds must be 0.6..2",
      ]);
    }
    expect("holdSeconds" in accept({ ...gg, events: [fb()] }).events[0]).toBe(
      false,
    );
    expect(errorsOf({ ...gg, events: [fb({ nowSound: "nope-1" })] })).toEqual([
      'events[0]: nowSound "nope-1" is not known',
    ]);
    expect(
      errorsOf({ ...gg, events: [fb({ forwardSound: "nope-1" })] }),
    ).toEqual(['events[0]: forwardSound "nope-1" is not known']);
    expect(
      errorsOf({
        ...gg,
        events: [fb(), { ply: 3, kind: "freeze" }],
      }),
    ).toEqual([
      "ply 3 has a flashback and a freeze; the flashback is the ply's explanation, so use it alone",
    ]);
    // One rewind a video (Wall Game Director, 2026-12-26).
    expect(errorsOf({ ...base, ending: "replay", events: [fb()] })).toEqual([
      'a flashback and the "replay" ending both rewind the board, and a video has one rewind: use ending "gg" or "ko", or drop the flashback',
    ]);
    expect(errorsOf({ ...base, ending: "ko", events: [fb()] })).toEqual([]);
    // The rewind's sound on another event counts too (review 245 N3).
    const own = { ply: 3, kind: "sound", sound: "rewind-1" };
    expect(errorsOf({ ...base, ending: "replay", events: [own] })).toEqual([
      'the "replay" ending plays rewind-1 itself, and a video has it once: give the event another sound, or use ending "gg" or "ko"',
    ]);
    expect(errorsOf({ ...base, ending: "gg", events: [own] })).toEqual([]);
    // Every reader of a list's sounds sees both of its sounds.
    expect(eventSoundKeys(fb())).toEqual(["rewind-1", "forward-1", "clang-1"]);
    expect(eventSoundKeys({ sound: "slam-1" })).toEqual(["slam-1"]);
  });

  test("rejects a ply past the last move and a cell off the board", () => {
    const edl = accept({
      ...base,
      events: [{ ply: 3, kind: "laugh", cell: "z9" }],
    });
    expect(
      checkEdlAgainstGame(edl, {
        notations,
        cols: 8,
        rows: 8,
        initialState: START_8,
      }),
    ).toHaveLength(2);
  });
});

describe("music", () => {
  const cue = (fromPly: number, track: string) => ({ fromPly, track });
  const ok = (music: unknown, more = {}) =>
    validateEdl({ ...base, ...more, music }).ok;

  test("is optional, null when absent, [] for none, and a list of cues of site tracks", () => {
    expect(accept(base).music).toBe(null);
    expect(accept({ ...base, music: [cue(0, "a-legend")] }).music).toEqual([
      cue(0, "a-legend"),
    ]);
    expect(ok([cue(0, "deja-vus"), cue(9, "a-legend")])).toBe(true);
    // A track may come back; a third different one has no credit line.
    expect(
      ok([cue(0, "deja-vus"), cue(9, "a-legend"), cue(20, "deja-vus")]),
    ).toBe(true);
    expect(
      ok([cue(0, "deja-vus"), cue(9, "a-legend"), cue(20, "skippy")]),
    ).toBe(false);
    expect(
      ok([
        cue(0, "deja-vus"),
        cue(9, "a-legend"),
        cue(20, "deja-vus"),
        cue(25, "a-legend"),
      ]),
    ).toBe(false);
    // [] is no music at all (Nil, 2026-10-28: "maybe just try without?").
    expect(accept({ ...base, music: [] }).music).toEqual([]);
    expect(ok([cue(0, "darude")])).toBe(false);
    expect(ok([{ ...cue(0, "a-legend"), volume: 1 }])).toBe(false);
  });

  test("refuses the string form of before cues with the cue to write", () => {
    expect(validateEdl({ ...base, music: "deja-vus" }).errors).toEqual([
      'music is a cue list now: [{ "fromPly": 0, "track": "deja-vus" }]',
    ]);
  });

  test("opens at ply 0, then changes the track at later plies", () => {
    expect(ok([cue(0, "deja-vus")])).toBe(true);
    expect(ok([cue(1, "deja-vus")])).toBe(false);
    expect(ok([cue(0, "deja-vus"), cue(0, "a-legend")])).toBe(false);
    expect(
      ok([cue(0, "deja-vus"), cue(4, "a-legend"), cue(3, "deja-vus")]),
    ).toBe(false);
    expect(ok([cue(0, "deja-vus"), cue(9, "deja-vus")])).toBe(false);
    expect(ok([cue(0, "deja-vus"), cue(1.5, "a-legend")])).toBe(false);
  });

  test("a cue past the last move fails against the game", () => {
    const game = { notations: ["Ce7", "Cf7", "^a4.^h4"], cols: 8, rows: 8 };
    const at = (ply: number) =>
      checkEdlAgainstGame(
        accept({ ...base, music: [cue(0, "deja-vus"), cue(ply, "a-legend")] }),
        { ...game, initialState: START_8 },
      );
    expect(at(2)).toEqual([]);
    expect(at(3)).toEqual([
      "ply 3 is past the last move (the game has 3 plies, 0-based)",
    ]);
  });
});

describe("the VS and finish sounds", () => {
  test("default to DEFAULT_SLOT_SOUNDS, and take only a known sound", () => {
    expect(accept(base)).toMatchObject(DEFAULT_SLOT_SOUNDS);
    expect(DEFAULT_SLOT_SOUNDS.finishSound).not.toBe("shotgun-1");
    expect(
      accept({ ...base, vsSound: "reveal-1", finishSound: "fuahhh-1" }),
    ).toMatchObject({ vsSound: "reveal-1", finishSound: "fuahhh-1" });
    expect(validateEdl({ ...base, finishSound: "airhorn-9" }).ok).toBe(false);
    expect(validateEdl({ ...base, vsSound: "toString" }).ok).toBe(false);
  });

  test("the VS card takes no shotgun; the finish may (Nil, 2026-12-07, C95)", () => {
    expect(memeFamily(DEFAULT_SLOT_SOUNDS.vsSound)).not.toBe("shotgun");
    for (const key of ["shotgun-1", "shotgun-2", "shotgun-3", "shotgun-4"]) {
      expect(validateEdl({ ...base, vsSound: key }).errors).toContain(
        `vsSound ${key}: no shotgun on the VS card (Nil, 2026-12-07, C95); take fightbell-1, reveal-1, gong-1, sword-1 or punch-1`,
      );
    }
    expect(accept({ ...base, finishSound: "shotgun-2" })).toMatchObject({
      finishSound: "shotgun-2",
    });
  });

  test("a narrated list has no VS sound, and one that names a VS sound is refused (Nil, 2026-12-21, C106)", () => {
    const narration = [{ ply: "vs", text: "each cat hunts the other mouse." }];
    const narrated = accept({ ...base, narration });
    expect("vsSound" in narrated).toBe(false);
    expect(narrated.finishSound).toBe(DEFAULT_SLOT_SOUNDS.finishSound);
    expect(edlSoundUses(narrated).map(([where]) => where)).toEqual([
      "finishSound",
    ]);
    expect(
      validateEdl({ ...base, narration, vsSound: "sword-1" }).errors,
    ).toContain(
      'vsSound "sword-1": a narrated video has no VS sound (Nil, 2026-12-21, C106: it clutters the first line); leave vsSound out',
    );
    // A list with no narration keeps its VS sound.
    expect(accept(base).vsSound).toBe(DEFAULT_SLOT_SOUNDS.vsSound);
  });

  test("edlSoundUses names the slots, then each event with a sound", () => {
    const edl = accept({
      ...base,
      finishSound: "bell-2",
      events: [
        { ply: 15, kind: "zoom", frame: ["^h4", "g4"] },
        { ply: 16, kind: "scared", cell: "e7", sound: "pointing-2" },
      ],
    });
    expect(edlSoundUses(edl)).toEqual([
      ["vsSound", DEFAULT_SLOT_SOUNDS.vsSound],
      ["finishSound", "bell-2"],
      ["ply 16", "pointing-2"],
    ]);
  });
});

describe("skins (Nil, 2026-12-07, C96)", () => {
  test("a seat's cat is the plain one or a bot's; nothing else can be picked", () => {
    const skins = { red: { cat: "easy" }, blue: { cat: "default" } };
    expect(accept({ ...base, skins })).toMatchObject({ skins });
    expect(accept(base)).not.toHaveProperty("skins");
    for (const bad of [
      { green: { cat: "easy" } },
      { red: { mouse: "default" } },
      { red: { cat: "cat82.svg" } },
      { red: { cat: "https://x.test/cat.svg" } },
      { red: "easy" },
    ]) {
      expect(validateEdl({ ...base, skins: bad }).ok).toBe(false);
    }
  });
  test("skinsKey is the same for the same picks in any order", () => {
    expect(
      skinsKey({ skins: { blue: { cat: "default" }, red: { cat: "easy" } } }),
    ).toBe("red:cat=easy;blue:cat=default");
    expect(skinsKey({})).toBeUndefined();
    // A lab game's capture shows another cat when its human changes seats.
    expect(skinsKey({ bro: 2, skins: { red: { cat: "easy" } } })).toBe(
      "bro=2;red:cat=easy",
    );
  });
  test("the seat the video calls Bro has the plain cat; a bot has the pick, else its own", () => {
    const seat = (playerId: number, configType: string, botCoat?: string) => ({
      playerId,
      configType,
      appearance: { pawnColor: "red", ...(botCoat && { botCoat }) },
    });
    const lab = {
      red: seat(1, "bot", "normal"),
      blue: seat(2, "bot", "superhuman"),
    };
    expect(seatCats(lab, { bro: 1 })).toEqual({
      red: "default",
      blue: "superhuman",
    });
    expect(seatCats(lab, { bro: 2 })).toEqual({
      red: "normal",
      blue: "default",
    });
    expect(
      seatCats(lab, {
        bro: 1,
        skins: { red: { cat: "easy" }, blue: { cat: "puzzle" } },
      }),
    ).toEqual({ red: "default", blue: "puzzle" });
    const site = { red: seat(1, "human"), blue: seat(2, "bot", "easy") };
    expect(seatCats(site, {})).toEqual({ red: "default", blue: "easy" });
    // Two people are "Red" and "Blue", so the list may tell them apart.
    const people = { red: seat(1, "human"), blue: seat(2, "human") };
    expect(seatCats(people, { skins: { blue: { cat: "easy" } } })).toEqual({
      red: "default",
      blue: "easy",
    });
  });
});

describe("startPly and coldOpenPly", () => {
  test("startPly is 0: a daily video shows the full story", () => {
    expect(accept(base)).toMatchObject({ startPly: 0, coldOpenPly: null });
    expect(accept({ ...base, startPly: 0 })).toMatchObject({ startPly: 0 });
    // Nil, 2026-10-28: "i noticed you start videos in the middle of a
    // game. i would avoid this."
    expect(validateEdl({ ...base, startPly: 6 }).errors).toEqual([
      "startPly is 6; a daily video shows the full story of the game, so it starts at 0 (a quiet stretch can be a fastForward range)",
    ]);
    expect(validateEdl({ ...base, startPly: -1 }).ok).toBe(false);
  });

  test("a cold open is a ply of the game", () => {
    expect(validateEdl({ ...base, coldOpenPly: 1.5 }).ok).toBe(false);
    const game = {
      notations: ["Ce7", "Cf7", "^a4.^h4"],
      cols: 8,
      rows: 8,
      initialState: START_8,
    };
    expect(
      checkEdlAgainstGame(accept({ ...base, coldOpenPly: 2 }), game),
    ).toEqual([]);
    expect(
      checkEdlAgainstGame(accept({ ...base, coldOpenPly: 3 }), game),
    ).toHaveLength(1);
  });
});

describe("introPaths", () => {
  test("is on by default, may be turned off, and is a boolean", () => {
    // Nil, 2026-10-28: the intro must explain the gist of the game.
    expect(accept(base)).toMatchObject({ introPaths: true });
    expect(accept({ ...base, introPaths: false })).toMatchObject({
      introPaths: false,
    });
    expect(validateEdl({ ...base, introPaths: "yes" }).errors).toEqual([
      "introPaths must be true or false",
    ]);
  });
});

describe("wallHand", () => {
  // C110 (2026-12-24): a hand sets each wall down.
  test("is stored only when the list sets it", () => {
    expect(accept(base)).not.toHaveProperty("wallHand");
    expect(accept({ ...base, wallHand: true })).toMatchObject({
      wallHand: true,
    });
    expect(accept({ ...base, wallHand: false })).toMatchObject({
      wallHand: false,
    });
    // Only the first plies (C111, Nil: "only for the first few seconds").
    expect(accept({ ...base, wallHand: 5 })).toMatchObject({ wallHand: 5 });
    for (const wallHand of [-1, 1.5, "yes"]) {
      expect(validateEdl({ ...base, wallHand }).errors).toEqual([
        "wallHand must be the last ply with the hand, or true (all) or false (none)",
      ]);
    }
  });
  test("ends before a cold open's and a callback's ply, and before a puzzle", () => {
    const said = (raw: object, wallHand: true | number = true) =>
      (
        (validateEdl({ ...base, ...raw, wallHand }).errors ?? []) as string[]
      ).filter((e) => e.includes("wallHand"));
    expect(said({ coldOpenPly: 2 })).toEqual([
      "wallHand does not go with coldOpenPly: end the hand before that ply",
    ]);
    expect(said({ coldOpenPly: 2 }, 1)).toEqual([]);
    const puzzle = { ply: 3, n: 1, cta: "solve it: wallgame.io/go/1" };
    expect(said({ puzzle })).toEqual([
      "wallHand true does not go with a puzzle: name its last ply",
    ]);
    expect(said({ puzzle }, 5)).toEqual([]);
    const explain = { ply: 8, kind: "explain" };
    expect(
      said({ events: [{ ...explain, callback: { wall: ">e4" } }] }),
    ).toEqual([
      "events[0]: wallHand does not go with an explain's callback (ply 8): end the hand before that ply",
    ]);
    expect(
      said({ events: [{ ...explain, callback: { wall: ">e4" } }] }, 7),
    ).toEqual([]);
    expect(said({ events: [explain] })).toEqual([]);
  });
});

describe("variety", () => {
  // Nil, 2026-10-28: "the exclamation mark and sweat is overused. 3 times.
  // add a rule that variety is important."
  const scared = (ply: number) => ({ ply, kind: "scared", cell: "e7" });
  // 2026-11-20 (C76): "don't use the same effect twice".
  const errors = (events: object[], more: object = {}) =>
    validateEdl({ ...base, ...more, events }).errors;
  const sound = (ply: number, key: string) => ({
    ply,
    kind: "sound",
    sound: key,
  });

  test("a moment kind, or an overlay asset, once", () => {
    expect(validateEdl({ ...base, events: [scared(8)] }).ok).toBe(true);
    expect(errors([scared(8), scared(11)])).toEqual([
      "scared is used 2 times (ply 8, ply 11); at most 1 in a video: vary the moments",
    ]);
    // Every react emoji is one kind.
    const react = (ply: number, emoji: string) => ({
      ply,
      kind: "react",
      cell: "e7",
      emoji,
    });
    expect(errors([react(3, "skull"), react(9, "clown")])).toEqual([
      "react is used 2 times (ply 3, ply 9); at most 1 in a video: vary the moments",
    ]);
    const toast = (ply: number) => ({
      ply,
      kind: "overlay",
      form: "clip",
      asset: "chat-toast",
      text: "gg",
    });
    expect(errors([toast(3), toast(9)])).toEqual([
      "the overlay chat-toast is used 2 times (ply 3, ply 9); at most 1 in a video: vary the moments",
    ]);
  });

  test("a meme sound once, on any kind of event and in the slots", () => {
    expect(
      errors([{ ...scared(8), sound: "boom-4" }, sound(11, "boom-4")]),
    ).toContain(
      "the sound boom-4 is used 2 times (ply 8, ply 11); at most 1 in a video: vary the moments",
    );
    expect(
      errors([sound(3, "violin-1")], { finishSound: "violin-1" }),
    ).toContain(
      "the sound violin-1 is used 2 times (ply 3, finishSound); at most 1 in a video: vary the moments",
    );
  });

  test("zoom, path and sound are kinds that may come again", () => {
    const zoom = (ply: number) => ({ ply, kind: "zoom", frame: ["e7"] });
    const path = (ply: number) => ({ ply, kind: "path", cell: "e7" });
    const plies = [1, 5, 9];
    const keys = ["boom-4", "hit-1", "gulp-1"];
    expect(
      errors(plies.flatMap((p, i) => [zoom(p), path(p), sound(p, keys[i])])),
    ).toBeUndefined();
  });
});

describe("the payoff caption beat", () => {
  test("defaults to none, and holds the caption's limits", () => {
    expect(accept(base)).toMatchObject({ payoff: null });
    const payoff = { ply: 4, text: "now it's 19 💀" };
    expect(accept({ ...base, payoff })).toMatchObject({ payoff });
    const refused = (raw: object) => validateEdl({ ...base, ...raw }).ok;
    expect(refused({ payoff: { ply: 4, text: "" } })).toBe(false);
    expect(refused({ payoff: { ply: 4, text: "a b c d e f g" } })).toBe(false);
    expect(refused({ payoff: { ply: 4 } })).toBe(false);
    expect(refused({ payoff: { ply: 4, text: "ok", at: 1 } })).toBe(false);
    expect(refused({ caption: "", payoff })).toBe(false);
  });

  test("is on a ply the game has", () => {
    const game = {
      notations: ["Ce7", "Cf7", "^a4.^h4"],
      cols: 8,
      rows: 8,
      initialState: START_8,
    };
    const at = (ply: number) =>
      checkEdlAgainstGame(
        accept({ ...base, payoff: { ply, text: "now" } }),
        game,
      );
    expect(at(2)).toEqual([]);
    expect(at(3)).toHaveLength(1);
  });

  test("a second payoff (payoff2) follows the payoff, with the same limits (C90)", () => {
    const payoff = { ply: 4, text: "3 to 13. humbled 💀" };
    const payoff2 = { ply: 9, text: "free win. bro's just trolling 😭" };
    expect(accept({ ...base, payoff })).toMatchObject({ payoff2: null });
    expect(accept({ ...base, payoff, payoff2 })).toMatchObject({
      payoff,
      payoff2,
    });
    const refused = (raw: object) => validateEdl({ ...base, ...raw }).ok;
    expect(refused({ payoff2 })).toBe(false);
    expect(refused({ payoff, payoff2: { ply: 4, text: "same ply" } })).toBe(
      false,
    );
    expect(refused({ payoff, payoff2: { ply: 3, text: "before" } })).toBe(
      false,
    );
    expect(refused({ payoff, payoff2: { ply: 9, text: "" } })).toBe(false);
    expect(
      refused({ payoff, payoff2: { ply: 9, text: "a b c d e f g" } }),
    ).toBe(false);
    expect(refused({ payoff, payoff2: { ply: 9, text: "ok", at: 1 } })).toBe(
      false,
    );
  });

  test("payoff2 is on a ply the game has", () => {
    const game = {
      notations: ["Ce7", "Cf7", "^a4.^h4"],
      cols: 8,
      rows: 8,
      initialState: START_8,
    };
    const at = (ply: number) =>
      checkEdlAgainstGame(
        accept({
          ...base,
          payoff: { ply: 0, text: "now" },
          payoff2: { ply, text: "then" },
        }),
        game,
      );
    expect(at(2)).toEqual([]);
    expect(at(3)).toHaveLength(1);
  });
});

describe("fastForward pace ranges", () => {
  const ff = { fromPly: 1, toPly: 3, secondsPerMove: 0.2, fastForward: true };
  test("run at 0.2-0.3 s a move, tagged by how much faster they are", () => {
    expect(accept({ ...base, pace: [ff] }).pace).toEqual([ff]);
    const plain = { fromPly: 0, toPly: 1, secondsPerMove: 1 };
    expect(accept({ ...base, pace: [plain] }).pace).toEqual([
      { ...plain, fastForward: false },
    ]);
    const refused = (raw: object) => validateEdl({ ...base, ...raw }).ok;
    expect(refused({ pace: [{ ...ff, secondsPerMove: 0.4 }] })).toBe(false);
    expect(refused({ pace: [{ ...ff, fastForward: "yes" }] })).toBe(false);
    expect(fastForwardTag(0.2)).toBe("x4");
    expect(fastForwardTag(0.3)).toBe("x3");
  });

  test("hold no moment and no cold open, and end before the last move", () => {
    const refused = (raw: object) => validateEdl({ ...base, ...raw }).ok;
    expect(
      refused({
        pace: [ff],
        events: [{ ply: 2, kind: "stamp", text: "NOPE" }],
      }),
    ).toBe(false);
    expect(refused({ pace: [ff], coldOpenPly: 3 })).toBe(false);
    expect(
      refused({ pace: [ff], events: [{ ply: 4, kind: "stamp", text: "OK" }] }),
    ).toBe(true);
    const game = {
      notations: ["Ce7", "Cf7", "Ce6", "Cf6", "^a4.^h4"],
      cols: 8,
      rows: 8,
      initialState: START_8,
    };
    expect(checkEdlAgainstGame(accept({ ...base, pace: [ff] }), game)).toEqual(
      [],
    );
    expect(
      checkEdlAgainstGame(
        accept({ ...base, pace: [{ ...ff, toPly: 4 }] }),
        game,
      ),
    ).toEqual([
      "pace[0] fast-forwards to ply 4; a fastForward range ends before the last move (4)",
    ]);
  });
});

describe("the VS card's goal line", () => {
  test("is the rules guide's sentence, and absent for a variant with no guide", () => {
    expect(goalSentenceFor("classic")).toBe(
      "The first cat to reach home wins.",
    );
    expect(goalSentenceFor("standard")).toBe(
      "Cat captures the opponent's mouse.",
    );
    expect(goalSentenceFor("survival")).toBeNull();
  });
});

describe("SAFE_AREA", () => {
  test("is the Reels spec's 6% sides, 14% top and 35% bottom of the frame", () => {
    expect(FRAME).toEqual({ w: 1080, h: 1920 });
    // info/daily-video-quality.md item 3: x 65-1015, y 269-1248.
    expect(SAFE_AREA).toEqual({ x: 65, y: 269, w: 950, h: 979 });
  });
});

describe("dailySeatColors", () => {
  test("colours the AI red, else the first seat red (two bots too)", () => {
    expect(dailySeatColors({ 1: false, 2: true })).toEqual({
      1: "blue",
      2: "red",
    });
    expect(dailySeatColors({ 1: true, 2: false })).toEqual({
      1: "red",
      2: "blue",
    });
    expect(dailySeatColors({ 1: false, 2: false })).toEqual({
      1: "red",
      2: "blue",
    });
    expect(dailySeatColors({ 1: true, 2: true })).toEqual({
      1: "red",
      2: "blue",
    });
    expect(dailySideNames({ 1: false, 2: true })).toEqual({
      1: "Blue",
      2: "Red",
    });
    expect(dailySideNames({ 1: true, 2: true })).toEqual({
      1: "Red",
      2: "Blue",
    });
  });
});

describe("lead zoom", () => {
  // 4x4, as in daily-candidates.test.ts: P1 cat a4, mouse d1; P2 cat a1,
  // mouse d4. "Cc4", ">c4.>c3", "Cc3": P1's cat, P2's walls, P1's cat.
  const start: CustomSetupStandardInitialState = {
    pawns: {
      p1: { cat: [0, 0], mouse: [3, 3] },
      p2: { cat: [3, 0], mouse: [0, 3] },
    },
    walls: [],
    turn: { playerId: 1, actionsTaken: [] },
  };
  const moves = ["Cc4", ">c4.>c3", "Cc3"];
  const game = { notations: moves, cols: 4, rows: 4, initialState: start };
  const lead = (ply: number, frame: string[]) =>
    accept({ ...base, events: [{ ply, kind: "zoom", frame, lead: true }] });

  test("is off unless asked for, and is true or false", () => {
    expect(
      (
        accept({ ...base, events: [{ ply: 2, kind: "zoom", frame: ["c3"] }] })
          .events[0] as { lead: boolean }
      ).lead,
    ).toBe(false);
    expect((lead(2, ["c4", "c3"]).events[0] as { lead: boolean }).lead).toBe(
      true,
    );
    expect(
      validateEdl({
        ...base,
        events: [{ ply: 2, kind: "zoom", frame: ["c3"], lead: "yes" }],
      }).errors,
    ).toContain("events[0]: lead must be true or false");
  });

  test("a move plays one freeze, lead zoom or lead path before it lands", () => {
    const zoom = { ply: 4, kind: "zoom", frame: ["c3"], lead: true };
    const path = { ply: 4, kind: "path", cell: "c3", lead: true };
    for (const events of [
      [zoom, { ply: 4, kind: "freeze" }],
      [zoom, { ...zoom, frame: ["c4"] }],
      [path, { ply: 4, kind: "freeze" }],
      [path, zoom],
    ]) {
      expect(validateEdl({ ...base, events }).errors).toContain(
        "ply 4 has more than one freeze, lead zoom or lead path; a move plays one of them before it lands",
      );
    }
    // A lead zoom and a landing zoom on one ply are fine, and so are a
    // freeze and a path after the move.
    for (const events of [
      [zoom, { ply: 4, kind: "zoom", frame: ["c4"] }],
      [
        { ply: 4, kind: "freeze" },
        { ...path, lead: false },
      ],
    ]) {
      expect(validateEdl({ ...base, events }).ok).toBe(true);
    }
  });

  test("pawnMovesOf follows GameState's replay, whichever side starts", () => {
    const check = (
      initialState: CustomSetupStandardInitialState,
      notations: string[],
    ) => {
      const { states } = replayDistances({
        variant: "standard",
        boardWidth: 4,
        boardHeight: 4,
        initialState,
        moves: notations,
      });
      const cells = (state: (typeof states)[number]) => {
        const out: Record<string, string> = {};
        for (const player of [1, 2] as const) {
          for (const type of ["cat", "mouse"] as const) {
            const c = pawnCell(state.pawns, player, type);
            if (c) out[`${player}-${type}`] = cellToStandardNotation(c, 4);
          }
        }
        return out;
      };
      const moved = pawnMovesOf({ initialState, notations, rows: 4 });
      expect(moved).toHaveLength(notations.length);
      moved.forEach((ms, ply) => {
        const before = cells(states[ply]);
        const after = cells(states[ply + 1]);
        const changed = Object.keys(after)
          .filter((k) => before[k] !== after[k])
          .map((k) => ({ from: before[k], to: after[k] }));
        expect(ms).toEqual(changed);
      });
    };
    check(start, moves);
    check({ ...start, turn: { playerId: 2, actionsTaken: [] } }, [
      "Mc4",
      "Md2",
      ">b4.>b3",
      "Ca3",
    ]);
  });

  test("the frame must hold the move's start and end cells", () => {
    expect(checkEdlAgainstGame(lead(2, ["c4", "c3"]), game)).toEqual([]);
    // A frame box holds the cells between its terms too.
    expect(checkEdlAgainstGame(lead(2, ["b4", "d2"]), game)).toEqual([]);
    expect(checkEdlAgainstGame(lead(2, ["c3", "d3"]), game)).toEqual([
      "events[0]: the lead zoom's frame must hold the move c4 -> c3 of ply 2; add c4 to frame",
    ]);
    expect(checkEdlAgainstGame(lead(1, [">c4"]), game)).toEqual([
      "events[0]: a lead zoom plays a pawn's move, and ply 1 (>c4.>c3) moves no pawn",
    ]);
  });

  test("on a last move that catches, the frame needs only the catching step", () => {
    // P1: the cat goes a4 -> b4, then the mouse d1 -> d2; P2's cat waits on
    // d2 (lab-2026-12-19-41's end: the mouse walks into the cat).
    const walkIn = {
      cols: 4,
      rows: 4,
      initialState: {
        ...start,
        pawns: {
          p1: start.pawns.p1,
          p2: { cat: [2, 3], mouse: [0, 3] },
        },
      } satisfies CustomSetupStandardInitialState,
    };
    const last = { ...walkIn, notations: ["Cb4.Md2"] };
    expect(pawnMovesOf(last)).toEqual([
      [
        { from: "a4", to: "b4" },
        { from: "d1", to: "d2", meets: true },
      ],
    ]);
    expect(checkEdlAgainstGame(lead(0, ["d1", "d2"]), last)).toEqual([]);
    expect(checkEdlAgainstGame(lead(0, ["a4", "b4"]), last)).toEqual([
      "events[0]: the lead zoom's frame must hold the move d1 -> d2 of ply 0; add d1 and d2 to frame",
    ]);
    // Not the last move, or no catch: both steps, as before.
    const both = [
      "events[0]: the lead zoom's frame must hold the move a4 -> b4 of ply 0; add a4 and b4 to frame",
    ];
    expect(
      checkEdlAgainstGame(lead(0, ["d1", "d2"]), {
        ...walkIn,
        notations: ["Cb4.Md2", "Ca1"],
      }),
    ).toEqual(both);
    expect(
      checkEdlAgainstGame(lead(0, ["d1", "d2"]), {
        ...game,
        notations: ["Cb4.Md2"],
      }),
    ).toEqual(both);
  });

  test("a pawn that joins its own kind of the other side catches nothing", () => {
    const beside = { ...start.pawns, p2: { cat: [0, 1], mouse: [0, 3] } };
    expect(
      pawnMovesOf({
        initialState: { ...start, pawns: beside },
        notations: ["Cb4"],
        rows: 4,
      }),
    ).toEqual([[{ from: "a4", to: "b4" }]]);
  });

  test("an older report with no start position refuses a lead zoom", () => {
    const noStart = { ...game, initialState: null };
    expect(checkEdlAgainstGame(lead(2, ["c4", "c3"]), noStart)).toEqual([
      "a lead zoom needs the start position, and this game has none (an older report); make a new report",
    ]);
    expect(checkEdlAgainstGame(accept(base), noStart)).toEqual([]);
  });
});

describe("parsePlyWindow", () => {
  test("reads FROM..TO, both inclusive, at startPly or later", () => {
    expect(parsePlyWindow("12..18", 10)).toEqual({
      ok: true,
      from: 12,
      to: 18,
    });
    expect(parsePlyWindow("10..10", 10)).toEqual({
      ok: true,
      from: 10,
      to: 10,
    });
  });

  test("refuses a window the video cannot show or a malformed one", () => {
    expect(parsePlyWindow("9..18", 10).ok).toBe(false);
    expect(parsePlyWindow("18..12", 0).ok).toBe(false);
    for (const bad of ["12-18", "12..", "..18", "-1..4", "1.5..4", ""]) {
      expect(parsePlyWindow(bad, 0).ok).toBe(false);
    }
  });
});

describe("dailySeatNames (Nil, 2026-12-27: Bot and Bro, never a name)", () => {
  const bot = { configType: "bot", displayName: "Normal Bot" };
  const human = { configType: "human", displayName: "Guest Ibex" };
  test("a bot and a human: Bot and Bro", () => {
    expect(dailySeatNames({ red: bot, blue: human })).toEqual({
      red: "Bot",
      blue: "Bro",
    });
    expect(dailySeatNames({ red: human, blue: bot })).toEqual({
      red: "Bro",
      blue: "Bot",
    });
  });
  test("two bots: Red Bot and Blue Bot", () => {
    expect(dailySeatNames({ red: bot, blue: bot })).toEqual({
      red: "Red Bot",
      blue: "Blue Bot",
    });
  });
  test("two humans, guests or signed in: only Red and Blue (Nil, 2026-10-30, C16)", () => {
    expect(
      dailySeatNames({
        red: human,
        blue: { configType: "human", displayName: "nilmamano" },
      }),
    ).toEqual({ red: "Red", blue: "Blue" });
  });
  test("a lab game: bro's seat Bro and the other Bot, by playerId", () => {
    const one = { ...bot, playerId: 1 };
    const two = { ...bot, playerId: 2 };
    expect(dailySeatNames({ red: one, blue: two }, 1)).toEqual({
      red: "Bro",
      blue: "Bot",
    });
    expect(dailySeatNames({ red: one, blue: two }, 2)).toEqual({
      red: "Bot",
      blue: "Bro",
    });
    expect(() => dailySeatNames({ red: one, blue: two }, 3)).toThrow(
      /neither seat/,
    );
  });
  test("two humans: the one that the list calls bro is Bro, the other keeps its colour", () => {
    const one = { ...human, playerId: 1 };
    const two = { ...human, playerId: 2 };
    expect(dailySeatNames({ red: one, blue: two }, 1)).toEqual({
      red: "Bro",
      blue: "Blue",
    });
    expect(dailySeatNames({ red: one, blue: two }, 2)).toEqual({
      red: "Red",
      blue: "Bro",
    });
  });
  test("a bot and a human: the human is bro, and no list says other", () => {
    const seats = {
      red: { ...bot, playerId: 1 },
      blue: { ...human, playerId: 2 },
    };
    expect(() => dailySeatNames(seats, 1)).toThrow("the human is bro");
  });
  test("a seat with no kind is refused, never named Bro (VR1, review 79)", () => {
    expect(() => dailySeatNames({ red: {}, blue: bot })).toThrow(/no kind/);
    expect(() =>
      dailySeatNames({ red: human, blue: { configType: "robot" } }),
    ).toThrow(/no kind/);
  });
});

describe("a lab game's list (Wall Game PM, 2026-12-06; lab-game.mjs)", () => {
  const lab = { ...base, gameId: "lab-2026-12-06-01", bro: 2 };
  test("names bro's seat, and keeps it", () => {
    expect(accept(lab)).toMatchObject({ bro: 2 });
    expect(validateEdl({ ...lab, bro: undefined }).errors).toContain(
      "a lab game's list must name bro's seat: bro 1 or 2 (the playerId bro plays), got undefined",
    );
    expect(validateEdl({ ...lab, bro: 3 }).ok).toBe(false);
  });
  test("a site game may name it, for two humans, as 1 or 2", () => {
    expect(accept({ ...base, bro: 1 })).toMatchObject({ bro: 1 });
    expect(validateEdl({ ...base, bro: "red" }).errors).toEqual([
      'bro must be 1 or 2 (the playerId bro plays), got "red"',
    ]);
  });
  test("no puzzle, no game link, no word lab", () => {
    expect(
      validateEdl({
        ...lab,
        puzzle: { ply: 3, n: 3, cta: "solve it: wallgame.io/go/3" },
      }).errors,
    ).toContain(
      "a lab game has no puzzle: its /go link would open no position",
    );
    for (const cta of ["wallgame.io/go/4", "wallgame.io/game/abcd"]) {
      expect(validateEdl({ ...lab, cta }).ok).toBe(false);
    }
    // The play page names no game.
    expect(accept({ ...lab, cta: "stay humble: wallgame.io/go" })).toBeTruthy();
    for (const caption of ["lab bots go wild", "fresh from the LAB 💀"]) {
      expect(validateEdl({ ...lab, caption }).ok).toBe(false);
    }
    // "label" and "lab-..." inside the id are not the word.
    expect(accept({ ...lab, caption: "no label needed" })).toBeTruthy();
  });
});

describe("STRIP_AREA", () => {
  test("runs from SAFE_AREA's bottom to above every organic overlay", () => {
    expect(STRIP_AREA).toEqual({ x: 140, y: 1248, w: 800, h: 188 });
    expect(STRIP_AREA.y).toBe(SAFE_AREA.y + SAFE_AREA.h);
    // The caption, user and sound start 484 px above the frame's bottom,
    // and the buttons take the right 140 px (presets read 2026-10-28).
    expect(STRIP_AREA.y + STRIP_AREA.h).toBe(FRAME.h - 484);
    expect(STRIP_AREA.x + STRIP_AREA.w).toBe(FRAME.w - 140);
  });

  test("holds the strip to STRIP_AREA, the board to BOARD_AREA, text to TEXT_AREA", () => {
    expect(areaOf("strip")).toBe(STRIP_AREA);
    expect(areaOf("board")).toBe(BOARD_AREA);
    expect(areaOf("credit")).toBe(TEXT_AREA);
    expect(areaOf("caption")).toBe(TEXT_AREA);
  });
});

describe("LOOK (Nil, 2026-11-05, C58)", () => {
  test("a board as wide as the frame fits from the top bar to the floor", () => {
    expect(LOOK).toEqual({ top: 96, side: 20, floor: 1436 });
    expect(BOARD_AREA).toEqual({ x: 0, y: 96, w: 1080, h: 1340 });
    expect(BOARD_AREA.h).toBeGreaterThan(FRAME.w - 2 * LOOK.side);
    // Text keeps SAFE_AREA's sides, and keeps off the buttons below 826.
    expect(TEXT_AREA).toEqual({ x: 65, y: 96, w: 950, h: 1340 });
    expect(BUTTONS_ZONE).toEqual({ x: 940, y: 826, w: 140, h: 610 });
    const caption = { x: 65, y: 96, w: 950, h: 65 };
    expect(underButtons("caption", caption)).toBe(false);
    expect(underButtons("credit", { ...caption, y: 1200 })).toBe(true);
    expect(underButtons("board", { x: 24, y: 272, w: 1032, h: 1032 })).toBe(
      false,
    );
  });
});

describe("the path event", () => {
  const path = (more: object) => ({
    ...base,
    events: [{ ply: 0, kind: "path", cell: "e7", ...more }],
  });

  test("names a cell, and fills compare and holdSeconds", () => {
    expect(accept(path({})).events[0]).toMatchObject({
      compare: false,
      holdSeconds: DEFAULT_PATH_HOLD_SECONDS,
    });
    expect(
      accept(path({ compare: true, holdSeconds: 1.2 })).events[0],
    ).toMatchObject({
      compare: true,
      holdSeconds: 1.2,
    });
    expect(validateEdl(path({ cell: undefined })).ok).toBe(false);
    expect(validateEdl(path({ compare: "yes" })).ok).toBe(false);
    expect(validateEdl(path({ holdSeconds: 5 })).ok).toBe(false);
    expect(validateEdl(path({ frame: ["e7"] })).ok).toBe(false);
  });

  test("may lead, before its move, with no compare; stored only when set (C92)", () => {
    expect(accept(path({ lead: true })).events[0]).toMatchObject({
      lead: true,
      compare: false,
    });
    expect("lead" in accept(path({})).events[0]).toBe(false);
    expect(validateEdl(path({ lead: "yes" })).ok).toBe(false);
    expect(validateEdl(path({ lead: true, compare: true })).ok).toBe(false);
  });

  test("may name its hunter's seat, for two cats on one cell; stored only when set", () => {
    expect(accept(path({ hunter: "blue" })).events[0]).toMatchObject({
      hunter: "blue",
    });
    expect("hunter" in accept(path({})).events[0]).toBe(false);
    const green = validateEdl(path({ hunter: "green" }));
    expect(green.ok ? [] : green.errors).toEqual([
      'events[0]: hunter must be "red" or "blue"',
    ]);
  });

  test("needs a pawn on its cell after the move", () => {
    const game = {
      notations: ["Ce7", "Cf7", "^a4.^h4"],
      cols: 8,
      rows: 8,
      initialState: START_8,
    };
    // Ply 0 moves player 1's cat from a8 to e7.
    expect(checkEdlAgainstGame(accept(path({})), game)).toEqual([]);
    expect(checkEdlAgainstGame(accept(path({ cell: "a8" })), game)).toEqual([
      "events[0]: a path starts from a hunter, and no pawn stands on a8 after ply 0",
    ]);
    expect(
      checkEdlAgainstGame(accept(path({})), { ...game, initialState: null }),
    ).toEqual([
      "a path needs the start position, and this game has none (an older report); make a new report",
    ]);
  });
});

describe("the overlay event", () => {
  const overlay = (more: object, pace: object[] = []) => ({
    ...base,
    pace,
    events: [{ ply: 3, kind: "overlay", ...more }],
  });
  const toast = { form: "clip", asset: "chat-toast", text: "{blue} left" };
  const errorsOf = (raw: object): string[] =>
    (validateEdl(raw).errors as string[] | undefined) ?? [];

  test("names an asset of its form, and fills the asset's seconds", () => {
    // "{blue} left": a name (2 words) and 1 word read in 2.1 s, more than
    // the asset's 1.8.
    expect(accept(overlay(toast)).events[0]).toMatchObject({ seconds: 2.1 });
    expect(errorsOf(overlay({ ...toast, form: "panel" }))).toEqual([
      'events[0]: chat-toast is a clip; form must be "clip"',
    ]);
    expect(errorsOf(overlay({ ...toast, asset: "nope" }))[0]).toContain(
      "asset must be one of",
    );
    expect(errorsOf(overlay({ ...toast, seconds: 9 }))).toEqual([
      "events[0]: seconds must be 0.6..4",
    ]);
    expect(
      errorsOf(
        overlay({
          form: "bar",
          asset: "ending-caption",
          text: "gg",
          seconds: 2,
        }),
      ),
    ).toContain(
      "events[0]: ending-caption lasts as long as its moment; it takes no seconds",
    );
  });

  test("the eyes react is retired", () => {
    const eyes = { kind: "react", cell: "e7", emoji: "eyes" };
    expect(errorsOf(overlay(eyes))).toEqual([
      "events[0]: the eyes react is retired (Wall Game Director, 2026-12-29, meme cycle 20: on every threat the cat itself has big eyes); name another mark",
    ]);
  });

  test("the capture loading bar is retired", () => {
    expect(
      errorsOf(overlay({ form: "panel", asset: "capture-loading" })),
    ).toEqual([
      'events[0]: capture-loading is retired by Nil (2026-12-28, C118: "i dont like the error capture failed meme"); name another picture',
    ]);
  });

  test("shows its words at least their reading time", () => {
    // Nil, 2026-10-28: the compare card "goes away before i can read it".
    // path-compare draws 5 words ("2 12 STEPS TO CATCH"): 1.2 + 5 x 0.3.
    expect(
      accept(overlay({ form: "clip", asset: "path-compare" })).events[0],
    ).toMatchObject({ seconds: 2.7 });
    expect(
      errorsOf(overlay({ form: "clip", asset: "path-compare", seconds: 1.6 })),
    ).toEqual([
      "events[0]: 1.6 s is too short to read its 5 words: it needs 2.7 s (1.2 s + 0.3 s a word)",
    ]);
    // An emoji is no word; a longer seconds stays.
    expect(
      accept(overlay({ ...toast, text: "gg 💀💀", seconds: 3 })).events[0],
    ).toMatchObject({ seconds: 3 });
    // 10 words do not fit in 4 s.
    expect(
      errorsOf(
        overlay({
          ...toast,
          text: "a b c d e f g h i j",
        }),
      ),
    ).toEqual([
      "events[0]: its 10 words take 4.2 s to read (1.2 s + 0.3 s a word); at most 9 fit in 4 s",
    ]);
  });

  test("takes text where its asset does, with the seats' names only", () => {
    expect(errorsOf(overlay({ ...toast, text: undefined }))).toEqual([
      'events[0]: chat-toast needs "text"',
    ]);
    expect(
      errorsOf(overlay({ form: "clip", asset: "path-compare", text: "x" })),
    ).toEqual(["events[0]: path-compare shows no text"]);
    expect(errorsOf(overlay({ ...toast, text: "{me}{red}{red}" }))).toEqual([
      "events[0]: {me} is not a name; use {red} or {blue}",
      "events[0]: {red} may show once",
    ]);
    // A name counts as 12 characters: 29 + 12 = 41.
    expect(
      errorsOf(
        overlay({ ...toast, text: "{red} has left the game, sadly, ok" }),
      ),
    ).toEqual([
      "events[0]: text is 41 characters long (a name counts as 12); at most 40 are allowed",
    ]);
  });

  test("in a fast-forward, one overlay on its first ply that lasts the range", () => {
    const ff = (fromPly: number, toPly: number) => [
      { fromPly, toPly, secondsPerMove: 0.2, fastForward: true },
    ];
    // do-something is a cut-out clip since 2026-10-29; a clip or a panel
    // may cover the range.
    const clip = { form: "clip", asset: "do-something", seat: "blue" };
    // Its line reads in 2.1 s, fully shown: with its pop and fade, 2.45 s,
    // so 13 plies at 0.2 s.
    expect(accept(overlay(clip, ff(3, 15))).events[0]).toMatchObject({
      seconds: null,
    });
    expect(accept(overlay(toast, ff(3, 15))).events[0]).toMatchObject({
      seconds: null,
    });
    expect(errorsOf(overlay(clip, ff(3, 8)))).toEqual([
      "events[0]: the fastForward range 3-8 is on screen 1.20 s; do-something needs 2.45 s (2.1 s to be read, 0.35 s to come in and go out)",
    ]);
    // On screen as long as its reading time alone: the render would show it
    // fully for less, so the list is refused here (Video Reviewer 1, review
    // 55).
    expect(errorsOf(overlay(clip, ff(3, 13)))).toEqual([
      "events[0]: the fastForward range 3-13 is on screen 2.20 s; do-something needs 2.45 s (2.1 s to be read, 0.35 s to come in and go out)",
    ]);
    expect(errorsOf(overlay(clip, ff(2, 8)))[0]).toContain(
      "only one overlay on its first ply",
    );
    expect(
      errorsOf({
        ...base,
        pace: ff(3, 8),
        events: [{ ply: 3, kind: "scared", cell: "e7" }],
      })[0],
    ).toContain("only one overlay on its first ply");
    expect(errorsOf(overlay({ ...clip, seconds: 3 }, ff(3, 13)))[0]).toContain(
      "lasts the range",
    );
    // An asset that checkOverlay refuses gives that message alone (Video
    // Reviewer 1, review 254: it threw).
    const refused = (asset: string) =>
      errorsOf(overlay({ form: "panel", asset }, ff(3, 15)));
    for (const [asset, message] of [
      ["capture-loading", "capture-loading is retired by Nil"],
      ["nope", "asset must be one of"],
    ]) {
      const errors = refused(asset);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(message);
    }
    const two = {
      ...overlay(clip, ff(3, 15)),
      events: [
        { ply: 3, kind: "overlay", ...clip },
        { ply: 3, kind: "overlay", ...toast },
      ],
    };
    expect(errorsOf(two)).toEqual([
      "events[1]: the fastForward range 3-15 has an overlay already; it shows one",
    ]);
  });

  test("cuts a clip shorter, never holds it longer", () => {
    // A fixture asset: the registry has no clip yet (Nil rates them first).
    OVERLAYS["test-clip"] = {
      form: "clip",
      draw: "sequence",
      text: "none",
      seconds: 1.5,
      size: { w: 0.4, h: 0.4 },
      sequence: { dir: "test-clip", fps: 30, frames: 45, sha256: "0" },
      source: "test",
      claim: "None",
      likeness: "None",
      rating: null,
    };
    try {
      const clip = { form: "clip", asset: "test-clip" };
      expect(accept(overlay(clip)).events[0]).toMatchObject({ seconds: 1.5 });
      expect(
        accept(overlay({ ...clip, seconds: 0.9 })).events[0],
      ).toMatchObject({ seconds: 0.9 });
      expect(errorsOf(overlay({ ...clip, seconds: 2 }))).toEqual([
        "events[0]: test-clip is a 1.5 s clip; seconds may be at most that",
      ]);
    } finally {
      delete OVERLAYS["test-clip"];
    }
  });
});

describe("the overlay event's seat", () => {
  const ev = (more: object) => ({
    ...base,
    events: [{ ply: 3, kind: "overlay", form: "clip", ...more }],
  });
  test("names the portrait's seat, required on an asset that shows one", () => {
    expect(
      accept(ev({ asset: "reactor-shock", seat: "red", text: "brain cell" }))
        .events[0],
    ).toMatchObject({ seat: "red", seconds: 1.8 });
    expect(
      validateEdl(ev({ asset: "reactor-laugh", seat: "green" })).errors,
    ).toEqual([
      'events[0]: reactor-laugh shows a seat\'s portrait; seat must be "red" or "blue" (who reacts)',
    ]);
    expect(validateEdl(ev({ asset: "reactor-stare" })).errors).toEqual([
      'events[0]: reactor-stare shows a seat\'s portrait; seat must be "red" or "blue" (who reacts)',
    ]);
    // A reactor's label is one line: 28 characters, a name counting 12.
    expect(
      validateEdl(
        ev({
          asset: "reactor-shock",
          seat: "blue",
          text: "{blue}'s last brain cell",
        }),
      ).errors,
    ).toEqual([
      "events[0]: text is 30 characters long (a name counts as 12); at most 28 are allowed",
    ]);
    expect(
      validateEdl(ev({ asset: "chat-toast", text: "hi", seat: "red" })).errors,
    ).toEqual(["events[0]: chat-toast shows no seat"]);
  });
});

describe("the overlay event's pawn (Nil, 2026-10-30, C20: who emotes)", () => {
  const ev = (more: object, pace?: object[]) => ({
    ...base,
    ...(pace ? { pace } : {}),
    // A picture opens with a sound (C23); a test of no sound removes it.
    events: [
      { ply: 3, kind: "overlay", form: "clip", sound: "scared-2", ...more },
    ],
  });
  test("names the seat and piece, required on a picture a pawn emotes", () => {
    expect(
      accept(ev({ asset: "the-scream", pawn: "blue mouse" })).events[0],
    ).toMatchObject({ pawn: "blue mouse" });
    expect(
      accept(ev({ asset: "this-is-fine-mouse", pawn: "red mouse" })).events[0],
    ).toMatchObject({ pawn: "red mouse", seconds: 2.4 });
    for (const pawn of [undefined, "g1", "green mouse", "red rat"]) {
      expect(validateEdl(ev({ asset: "the-scream", pawn })).errors).toEqual([
        'events[0]: the-scream shows who emotes it; pawn must be a seat and a piece, as "red mouse" or "blue cat"',
      ]);
    }
    // A meme drawn for a mouse takes a mouse.
    expect(
      validateEdl(ev({ asset: "scream-mouse", pawn: "red cat" })).errors,
    ).toEqual(["events[0]: scream-mouse is drawn for a mouse, not a cat"]);
    expect(
      validateEdl(ev({ asset: "chat-toast", text: "hi", pawn: "red cat" }))
        .errors,
    ).toEqual(["events[0]: chat-toast is tied to no pawn"]);
  });
  test("opens with a sound (Nil, 2026-10-30, C23)", () => {
    expect(
      validateEdl(
        ev({ asset: "the-scream", pawn: "red mouse", sound: undefined }),
      ).errors,
    ).toEqual([
      'events[0]: the-scream is a picture a pawn emotes; it needs a "sound" as it opens',
    ]);
  });
  test("the resign card needs no meme sound: the finish slot plays as it opens", () => {
    expect(
      accept(ev({ asset: "resign-flag", pawn: "red mouse", sound: undefined }))
        .events[0],
    ).toMatchObject({ asset: "resign-flag", pawn: "red mouse" });
  });
  test("a clip that plays its own sound needs no meme sound; muted, it does", () => {
    const jjj = (o: object) =>
      ev({ asset: "gs-jjj-laugh", pawn: "red cat", sound: undefined, ...o });
    expect(accept(jjj({ audio: "own" })).events[0]).toMatchObject({
      asset: "gs-jjj-laugh",
      audio: "own",
    });
    expect(validateEdl(jjj({ audio: "muted" })).errors).toEqual([
      'events[0]: gs-jjj-laugh is a picture a pawn emotes; it needs a "sound" as it opens',
    ]);
    // A silent clip has no sound of its own to play.
    expect(
      validateEdl(
        ev({ asset: "gs-terio-ooh", pawn: "red cat", sound: undefined }),
      ).errors,
    ).toEqual([
      'events[0]: gs-terio-ooh is a picture a pawn emotes; it needs a "sound" as it opens',
    ]);
  });
  test("may name its place, one of the pawn places, on a pawn picture only", () => {
    expect(
      accept(ev({ asset: "the-scream", pawn: "red mouse", place: "top-left" }))
        .events[0],
    ).toMatchObject({ place: "top-left" });
    expect(
      validateEdl(
        ev({ asset: "the-scream", pawn: "red mouse", place: "middle" }),
      ).errors,
    ).toEqual([
      'events[0]: place must be one of bottom-right, bottom-left, top-right, top-left, bottom-middle, top-middle, right-middle, left-middle, got "middle"',
    ]);
    // A cage round its pawn has one place (overlays.mjs `around`).
    expect(
      validateEdl(
        ev({
          asset: "gs-jail-bars",
          pawn: "red mouse",
          sound: "slam-1",
          place: "top-left",
        }),
      ).errors,
    ).toEqual([
      "events[0]: gs-jail-bars goes round the red mouse; it has one place and takes no place",
    ]);
    // A green-screen clip stands next to its pawn (C59).
    expect(
      validateEdl(
        ev({
          asset: "gs-squidward-bm",
          pawn: "blue mouse",
          sound: "giggle-1",
          place: "left-middle",
        }),
      ).errors,
    ).toEqual([
      "events[0]: gs-squidward-bm stands next to the blue mouse (Nil, 2026-11-05, C59) and takes no place",
    ]);
    expect(
      validateEdl(ev({ asset: "chat-toast", text: "hi", place: "top-left" }))
        .errors,
    ).toEqual([
      "events[0]: chat-toast is tied to no pawn; only a picture a pawn emotes takes a place",
    ]);
  });
  test("never in a fast-forward: it holds its ply", () => {
    expect(
      validateEdl(
        ev({ asset: "the-scream", pawn: "red mouse" }, [
          { fromPly: 3, toPly: 15, secondsPerMove: 0.2, fastForward: true },
        ]),
      ).errors,
    ).toEqual([
      "events[0]: the-scream holds its ply until it closes, and a fast-forward holds none; put it on a ply outside the range",
    ]);
  });
});

describe("the ending's caption bar", () => {
  test("is on the last move only, with a line and no seconds", () => {
    const ev = (more: object) => ({
      ...base,
      events: [
        { kind: "overlay", form: "bar", asset: "ending-caption", ...more },
      ],
    });
    const game = {
      notations: ["a1", "a2", "a3"],
      cols: 8,
      rows: 8,
      initialState: null,
    };
    expect(
      checkEdlAgainstGame(accept(ev({ ply: 2, text: "gg" })), game),
    ).toEqual([]);
    expect(
      checkEdlAgainstGame(accept(ev({ ply: 1, text: "gg" })), game),
    ).toEqual([
      "events[0]: ending-caption captions the ending, so it is on the last move (ply 2), not ply 1",
    ]);
    expect(validateEdl(ev({ ply: 2 })).errors).toEqual([
      'events[0]: ending-caption needs "text"',
    ]);
    expect(validateEdl(ev({ ply: 2, text: "gg", seconds: 2 })).errors).toEqual([
      "events[0]: ending-caption lasts as long as its moment; it takes no seconds",
    ]);
  });

  test("may ring one pawn by seat and piece; no other overlay takes a ring", () => {
    const bar = {
      ply: 2,
      kind: "overlay",
      form: "bar",
      asset: "ending-caption",
      text: "gg",
    };
    expect(
      accept({ ...base, events: [{ ...bar, ring: "blue cat" }] }).events[0],
    ).toMatchObject({ ring: "blue cat" });
    expect(
      validateEdl({ ...base, events: [{ ...bar, ring: "green cat" }] }).errors,
    ).toEqual([
      'events[0]: ring must be a seat and a piece, as "blue cat" or "red mouse"',
    ]);
    expect(
      validateEdl({
        ...base,
        events: [
          {
            ply: 1,
            kind: "overlay",
            form: "panel",
            asset: "wasted",
            ring: "blue cat",
          },
        ],
      }).errors,
    ).toContain("events[0]: only the ending's bar takes a ring");
  });

  test('finishAt "bar" needs the bar, and no other value', () => {
    const bar = {
      ply: 2,
      kind: "overlay",
      form: "bar",
      asset: "ending-caption",
      text: "gg",
    };
    expect(accept({ ...base, finishAt: "bar", events: [bar] }).finishAt).toBe(
      "bar",
    );
    expect(accept({ ...base, events: [bar] })).not.toHaveProperty("finishAt");
    expect(validateEdl({ ...base, finishAt: "bar" }).errors).toEqual([
      'finishAt "bar" needs the ending\'s bar',
    ]);
    expect(
      validateEdl({ ...base, finishAt: "card", events: [bar] }).errors,
    ).toEqual(['finishAt must be "bar", got "card"']);
  });

  test("never with the ko ending: its thrown pawn crosses every place (a4wv, 2026-10-30)", () => {
    const bar = {
      ply: 2,
      kind: "overlay",
      form: "bar",
      asset: "ending-caption",
      text: "gg",
    };
    expect(
      validateEdl({ ...base, ending: "ko", events: [bar] }).errors,
    ).toEqual([
      'the ko ending takes no ending bar: its thrown pawn and banner cover every place the bar can take; use ending "gg" or "replay" with a bar, or drop the bar',
    ]);
    expect(accept({ ...base, ending: "gg", events: [bar] }).ending).toBe("gg");
    expect(accept({ ...base, ending: "ko", events: [] }).ending).toBe("ko");
  });
});

describe("the meme pack's clips", () => {
  const withEvent = (ev: object, more: object = {}) => ({
    ...base,
    ...more,
    events: [{ ply: 3, kind: "overlay", ...ev }],
  });
  const errorsOf = (raw: object): string[] =>
    (validateEdl(raw).errors as string[] | undefined) ?? [];
  // No registered clip keeps its sound today (the stamp's thud is muted,
  // Director Rewriter's source check, 2026-10-31): a test clip that does.
  const SOUNDED = "test-sounded-clip";
  beforeAll(() => {
    // Tied to no pawn, so these tests see only its sound.
    const stamp = OVERLAYS["stupid-stamp"];
    (OVERLAYS as Record<string, unknown>)[SOUNDED] = {
      ...stamp,
      pawn: false,
      sequence: { ...stamp.sequence, audio: true },
    };
  });
  afterAll(() => {
    delete (OVERLAYS as Record<string, unknown>)[SOUNDED];
  });
  const sounded = { form: "clip", asset: SOUNDED };

  test("a clip with its own sound says whether it plays", () => {
    expect(
      accept(withEvent({ ...sounded, audio: "own" })).events[0],
    ).toMatchObject({ audio: "own" });
    expect(
      accept(withEvent({ ...sounded, audio: "muted", sound: "slam-1" }))
        .events[0],
    ).toMatchObject({ audio: "muted", sound: "slam-1" });
    expect(errorsOf(withEvent(sounded))).toEqual([
      `events[0]: ${SOUNDED} has its own sound; audio must be "own" (it plays) or "muted"`,
    ]);
    expect(
      errorsOf(withEvent({ ...sounded, audio: "own", sound: "slam-1" })),
    ).toEqual([
      `events[0]: ${SOUNDED} plays its own sound; give no "sound", or make it "muted"`,
    ]);
    // A clip that keeps no sound takes no "audio".
    expect(
      errorsOf(
        withEvent({
          form: "clip",
          asset: "stupid-stamp",
          pawn: "red mouse",
          sound: "slam-1",
          audio: "muted",
        }),
      ),
    ).toEqual([
      'events[0]: stupid-stamp has no sound of its own; give no "audio"',
    ]);
    expect(
      accept(
        withEvent({
          form: "clip",
          asset: "stupid-stamp",
          pawn: "red mouse",
          sound: "slam-1",
        }),
      ).events[0],
    ).toMatchObject({ seconds: 1.533, sound: "slam-1", pawn: "red mouse" });
    // It goes beside the mover's pawn (meme-list.md), so it names it.
    expect(
      errorsOf(
        withEvent({ form: "clip", asset: "stupid-stamp", sound: "slam-1" }),
      ),
    ).toEqual([
      'events[0]: stupid-stamp shows who emotes it; pawn must be a seat and a piece, as "red mouse" or "blue cat"',
    ]);
  });

  test("a cover clip is cut shorter, never held longer", () => {
    expect(
      accept(withEvent({ form: "cover", asset: "confetti", seconds: 1.2 }))
        .events[0],
    ).toMatchObject({ seconds: 1.2 });
    expect(
      errorsOf(withEvent({ form: "cover", asset: "confetti", seconds: 2.5 })),
    ).toEqual([
      "events[0]: confetti is a 2 s clip; seconds may be at most that",
    ]);
  });

  test("the call to action: one line, at most 30 chars, names wallgame.io; stored only when set", () => {
    expect(accept({ ...base, cta: "play free at wallgame.io" }).cta).toBe(
      "play free at wallgame.io",
    );
    expect("cta" in accept(base)).toBe(false);
    expect(errorsOf({ ...base, cta: "play free now" })).toEqual([
      'cta must name wallgame.io (e.g. "play free at wallgame.io")',
    ]);
    expect(errorsOf({ ...base, cta: "play\nwallgame.io" })).toEqual([
      "cta must be one line",
    ]);
    expect(
      errorsOf({ ...base, cta: "your move: play free at wallgame.io" }),
    ).toEqual(["cta has 35 characters; at most 30"]);
    expect(errorsOf({ ...base, cta: "" })).toEqual([
      "cta must be a line of text",
    ]);
  });

  test("the opening clip is retired", () => {
    expect("opening" in accept(base)).toBe(false);
    expect(errorsOf({ ...base, opening: "curtain-open" })).toEqual([
      'opening is retired (Nil, 2026-11-05, C56): no cover clip opens a video; got "curtain-open"',
    ]);
  });
});
