import { describe, expect, test } from "bun:test";
import {
  allocateFrameRanges,
  holdAfterClip,
  restAfterEvents,
} from "./timeline-frames.mjs";

describe("video timeline frame allocation", () => {
  test("maps each move to a positive ordered frame and time range", () => {
    const timeline = Array.from({ length: 6 }, (_, ply) => ({
      kind: ply === 0 ? "initial" : "move",
      ply: ply - 1,
      seconds: 0.05,
      file: `${ply}.png`,
    }));
    const ranges = allocateFrameRanges(timeline, 30);

    expect(ranges.map((range) => range.endFrame - range.startFrame)).toEqual([
      2, 1, 2, 1, 2, 1,
    ]);
    expect(ranges.map((range) => range.ply)).toEqual([-1, 0, 1, 2, 3, 4]);
    expect(ranges.at(-1)?.endFrame).toBe(9);
    expect(ranges.every((range) => range.endFrame > range.startFrame)).toBe(
      true,
    );
  });

  test("refuses a zero-duration output range", () => {
    expect(() =>
      allocateFrameRanges(
        [{ kind: "move", ply: 0, seconds: 0.001, file: "0.png" }],
        30,
      ),
    ).toThrow("zero frames");
  });
});

describe("the hold after a clip beside a pawn (C110)", () => {
  const hold = (now, least) => holdAfterClip({ end: 20, now, least, fps: 30 });
  test("a clip still up: to its end, then the hand's time", () => {
    expect(hold(19, 0.3)).toBeCloseTo(1.3, 9);
    expect(hold(19, 0)).toBeCloseTo(1, 9);
  });
  test("a clip that ended in the ply's rest: only what the hand still lacks", () => {
    expect(hold(20.1, 0.3)).toBeCloseTo(0.2, 9);
    expect(hold(20.3, 0.3)).toBe(0);
    expect(hold(25, 0.4)).toBe(0);
  });
  test("with no hand, a clip that ended holds nothing", () => {
    expect(hold(20.1, 0)).toBe(0);
  });
  test("whole frames, never short", () => {
    expect(hold(19.99, 0.3) * 30).toBeCloseTo(10, 9);
  });
});

describe("the rest after a ply's events", () => {
  const rest = (now) =>
    restAfterEvents({ landedAt: 14.15, pace: 1.6, now, minRest: 0.3 });
  test("a short event (a sound): the ply holds its pace from the landing", () => {
    // v-2026-10-30-10 ply 12: buzzer-1 only, its events done 0.3 s after
    // the landing; the ply ends at 14.15 + 1.6 s, not 0.3 s later.
    expect(14.45 + rest(14.45)).toBeCloseTo(15.75, 9);
  });
  test("an event longer than the pace keeps its time, then the effects' rest", () => {
    expect(rest(17)).toBe(0.3);
    expect(rest(15.6)).toBeCloseTo(0.3, 9);
  });
});
