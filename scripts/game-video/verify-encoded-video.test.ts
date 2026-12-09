import { describe, expect, test } from "bun:test";
import { classifyFrames } from "./verify-encoded-video.mjs";

// Three board pictures as 16-pixel grey vectors: A and B differ, A2 is A
// again (a repeated position, as CCK6Pp-O's cat a5 / mouse b3 loop).
const picture = (v: number) => new Uint8Array(16).fill(v);
const A = picture(40);
const B = picture(120);

const ranges = [
  { kind: "initial", ply: 0, startFrame: 0, endFrame: 2 },
  { kind: "move", ply: 1, startFrame: 2, endFrame: 4 },
  { kind: "transition", startFrame: 4, endFrame: 5 },
  { kind: "move", ply: 2, startFrame: 5, endFrame: 7 },
];
const reference = [A, A, B, B, B, A, A];

interface Classified {
  ply: number;
  classifications: Record<string, number>;
}

describe("classifyFrames", () => {
  test("a ply whose picture repeats an earlier ply's passes (twins)", () => {
    const { classified } = classifyFrames({
      reference,
      actual: reference,
      ranges,
      fps: 30,
    }) as { classified: Classified[] };
    expect(classified.map((c) => c.ply)).toEqual([0, 1, 2]);
    // the repeated ply's frames match the first twin's picture
    expect(classified[2].classifications).toEqual({ 0: 2 });
  });

  test("a small difference (less than one wall) is not a twin", () => {
    // A with one pixel 5 levels brighter: MAE 0.31, less than one wall (about 0.5) and above TWIN_MAE
    const wall = picture(40);
    wall[0] = 45;
    const reference2 = [A, A, B, B, B, wall, wall];
    const actual = [A, A, B, B, B, wall, A];
    expect(() =>
      classifyFrames({ reference: reference2, actual, ranges, fps: 30 }),
    ).toThrow("decoded frame 6 classified as ply 0, expected 2");
  });

  test("a frame of another, different picture still fails", () => {
    const actual = [A, A, B, A, B, A, A];
    expect(() =>
      classifyFrames({ reference, actual, ranges, fps: 30 }),
    ).toThrow("decoded frame 3 classified as ply 0, expected 1");
  });
});
