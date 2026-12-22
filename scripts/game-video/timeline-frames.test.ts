import { describe, expect, test } from "bun:test";
import {
  allocateFrameRanges,
  captionShowsAt,
  raceWaitsForFlash,
  videoTimeline,
} from "./timeline-frames.mjs";

// Frames at 30 fps, as the renderer emits them one by one.
const FPS = 30;
const frames = (n: number, kind: string, ply: number) =>
  Array.from({ length: n }, () => ({ seconds: 1 / FPS, kind, ply, file: "f" }));

describe("allocateFrameRanges for a draft (sample)", () => {
  test("a 30 fps timeline at 15 fps keeps every other frame, on the same seconds", () => {
    const timeline = [
      ...frames(4, "move", 0),
      { seconds: 0.5, kind: "move", ply: 1, file: "g" },
    ];
    expect(() => allocateFrameRanges(timeline, 15)).toThrow("zero frames");
    const ranges = allocateFrameRanges(timeline, 15, { sample: true });
    // 1/30 s items end on frames 0.5, 1, 1.5, 2 at 15 fps: two get one.
    expect(ranges).toHaveLength(3);
    expect(ranges[0]).toMatchObject({
      timelineIndex: 0,
      startFrame: 0,
      endFrame: 1,
    });
    expect(ranges[1]).toMatchObject({
      timelineIndex: 2,
      startFrame: 1,
      endFrame: 2,
    });
    expect(ranges[2]).toMatchObject({
      timelineIndex: 4,
      startFrame: 2,
      endFrame: 10,
    });
  });
});

describe("videoTimeline", () => {
  test("puts moves and events on their frame, and sounds on their second", () => {
    const t = videoTimeline({
      fps: FPS,
      // 12.84 s is frame 385.2: allocateFrameRanges rounds it to 385.
      moves: [{ ply: 9, at: 12.84 }],
      events: [
        { index: 1, ply: 9, kind: "laugh", start: 12.85, end: 13.85 },
        { index: 0, ply: 9, kind: "zoom", start: 12.5, end: 14.2 },
      ],
      sounds: [
        { name: "seeya-3", role: "event", start: 12.851, event: 0 },
        { name: "pawn", role: "move", start: 12.85, event: null },
        { name: "music-slug", role: "music", start: 0, event: null },
      ],
    });
    expect(t.moves).toEqual([{ ply: 9, at: 12.83 }]);
    // In edl.events order, whatever order they played in.
    expect(t.events.map((e) => e.index)).toEqual([0, 1]);
    expect(t.events[0]).toEqual({
      index: 0,
      ply: 9,
      kind: "zoom",
      start: 12.5,
      end: 14.2,
    });
    expect(t.sounds).toEqual([
      { name: "music-slug", role: "music", start: 0, event: null },
      { name: "pawn", role: "move", start: 12.85, event: null },
      { name: "seeya-3", role: "event", start: 12.85, event: 0 },
    ]);
  });
});

describe("raceWaitsForFlash", () => {
  const waits = (
    events: { kind: string; lead?: boolean }[],
    overlayReadsCounter = false,
  ) => raceWaitsForFlash({ events, overlayReadsCounter });

  test("the counter waits for the ply's flash, after its plants too", () => {
    expect(waits([{ kind: "race" }])).toBe(true);
    expect(
      waits([{ kind: "plant" }, { kind: "plant" }, { kind: "race" }]),
    ).toBe(true);
  });

  test("with no flash it ticks as the move lands", () => {
    expect(waits([])).toBe(false);
    expect(waits([{ kind: "plant" }])).toBe(false);
  });

  test("it does not wait when the ply shows the new numbers before the flash", () => {
    // An explain plays with the landing, wherever it is in the list.
    expect(waits([{ kind: "race" }, { kind: "explain" }])).toBe(false);
    expect(waits([{ kind: "flashback" }, { kind: "race" }])).toBe(false);
    expect(waits([{ kind: "path" }, { kind: "race" }])).toBe(false);
    expect(waits([{ kind: "race" }], true)).toBe(false);
  });

  test("a walk drawn before the move, or after the flash, does not stop it", () => {
    expect(waits([{ kind: "path", lead: true }, { kind: "race" }])).toBe(true);
    expect(waits([{ kind: "race" }, { kind: "path" }])).toBe(true);
  });
});

describe("captionShowsAt", () => {
  const image = (seconds: number, caption?: string) => ({ seconds, caption });

  test("a payoff that shows as its move lands counts from the landing", () => {
    const images = [image(1, "setup"), image(0.5, "payoff")];
    expect(captionShowsAt({ images, text: "payoff", landedAt: 1 })).toBe(1);
  });

  test("a payoff that waits for its number counts from when it shows, not from the landing", () => {
    // The move lands at 1 s; two plants and then the race flash at 2.9 s.
    const images = [
      image(1, "setup"),
      image(1.9, "setup"),
      image(0.8, "payoff"),
    ];
    expect(captionShowsAt({ images, text: "payoff", landedAt: 1 })).toBeCloseTo(
      2.9,
    );
  });

  test("a cold open that shows it before its move does not count", () => {
    const images = [
      image(1, "payoff"),
      image(2, "setup"),
      image(0.5, "payoff"),
    ];
    expect(captionShowsAt({ images, text: "payoff", landedAt: 3 })).toBe(3);
  });

  test("with no image that shows it, or no caption at all, it is the landing", () => {
    const images = [image(1), image(1, "setup")];
    expect(captionShowsAt({ images, text: "payoff", landedAt: 1 })).toBe(1);
  });
});
