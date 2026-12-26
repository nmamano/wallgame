import { describe, expect, test } from "bun:test";
import {
  buildLandingScales,
  CAMERA_SETTLE_SECONDS,
  freezeCamera,
  leadPushCamera,
  REPLAY_PUSH,
  replayCamera,
  replayOrigin,
  zoomWaitAfterLanding,
} from "./camera-beats.mjs";

// C101 (Nil, 2026-12-15, v-2026-12-15-2 at 10 s): a camera move and a
// move's walls are never at the same moment.
const FPS = 30;
const SETTLE = Math.round(CAMERA_SETTLE_SECONDS * FPS);

describe("C101: the camera settles before a move lands", () => {
  test("a freeze goes back out and the whole board settles, in colour, before the move lands", () => {
    const frames = freezeCamera({
      scale: 1.6,
      push: 0.25,
      hold: 0.8,
      out: 0.25,
      fps: FPS,
    });
    // Push + hold, then the way back out, then the settle.
    expect(frames).toHaveLength(
      Math.round(1.05 * FPS) + Math.round(0.25 * FPS) + SETTLE,
    );
    const held = frames.filter((f) => f.phase === "hold");
    expect(held.every((f) => f.fade === 0 && f.scale > 1.59)).toBe(true);
    const out = frames.filter((f) => f.phase === "out");
    expect(out.at(-1)).toMatchObject({ scale: 1, fade: 1 });
    // The camera only goes back out: each frame of the way out is wider.
    out.slice(1).forEach((f, i) => expect(f.scale).toBeLessThan(out[i].scale));
    // The last SETTLE frames before the landing: the whole board, still.
    const last = frames.slice(-SETTLE);
    expect(
      last.every((f) => f.phase === "settle" && f.scale === 1 && f.fade === 1),
    ).toBe(true);
  });

  test("a lead zoom holds still at its scale before its move lands inside it", () => {
    const frames = leadPushCamera({ scale: 1.39, push: 0.35, fps: FPS });
    expect(frames).toHaveLength(Math.round(0.35 * FPS) + SETTLE);
    expect(frames.filter((f) => f.phase === "push").at(-1)?.scale).toBeCloseTo(
      1.39,
      10,
    );
    expect(frames.slice(-SETTLE).every((f) => f.scale === 1.39)).toBe(true);
  });
});

describe("C101: the camera moves only after the walls landed", () => {
  test("an explain's build-up holds its zoom as the move lands, then goes back out", () => {
    const scales = buildLandingScales({
      scale: 1.5,
      frames: 24,
      out: 0.4,
      fps: FPS,
    });
    expect(scales).toHaveLength(24);
    expect(scales.slice(0, SETTLE).every((s) => s === 1.5)).toBe(true);
    expect(scales[SETTLE]).toBeLessThan(1.5);
    expect(scales.at(-1)).toBe(1);
  });

  test("a build-up landing shorter than the settle and the way out still ends on the whole board", () => {
    const scales = buildLandingScales({
      scale: 1.5,
      frames: SETTLE + 2,
      out: 0.4,
      fps: FPS,
    });
    expect(scales.slice(0, SETTLE).every((s) => s === 1.5)).toBe(true);
    expect(scales.at(-1)).toBe(1);
  });

  test("an event zoom waits for the rest of the settle after its move lands", () => {
    // v-2026-12-15-2's capture zoom is a lead zoom; a plain zoom right
    // after the landing (no race tick) waits the whole settle.
    expect(zoomWaitAfterLanding({ landedAt: 10, now: 10 })).toBeCloseTo(
      CAMERA_SETTLE_SECONDS,
      10,
    );
    expect(zoomWaitAfterLanding({ landedAt: 10, now: 10.1 })).toBeCloseTo(
      CAMERA_SETTLE_SECONDS - 0.1,
      10,
    );
    // A race tick or an earlier event took that long already.
    expect(
      zoomWaitAfterLanding({ landedAt: 10, now: 10 + CAMERA_SETTLE_SECONDS }),
    ).toBe(0);
    expect(zoomWaitAfterLanding({ landedAt: 10, now: 11 })).toBe(0);
  });

  test("a landing that needs more time gets a longer settle, on one camera (C110)", () => {
    const settle = 0.62;
    const n = Math.round(settle * FPS);
    const freeze = { scale: 1.6, push: 0.25, hold: 0.8, out: 0.25, fps: FPS };
    const push = { scale: 1.5, push: 0.35, fps: FPS };
    expect(freezeCamera({ ...freeze, settle })).toHaveLength(
      freezeCamera(freeze).length + n - SETTLE,
    );
    const lead = leadPushCamera({ ...push, settle });
    expect(lead).toHaveLength(leadPushCamera(push).length + n - SETTLE);
    expect(
      lead.slice(-n).every((f) => f.phase === "settle" && f.scale === 1.5),
    ).toBe(true);
  });
});

describe("replayCamera", () => {
  const at = { x: 0.3, y: 0.7 };
  test("pushes in on the last move's cell, from the whole board, and stays", () => {
    expect(replayCamera(0, at)).toEqual({ scale: 1, ...at });
    expect(replayCamera(REPLAY_PUSH.seconds, at).scale).toBeCloseTo(2.1);
    expect(replayCamera(9, at).scale).toBeCloseTo(2.1);
  });
  test("the whole catch stays on the board, at an edge too", () => {
    const boxes = [
      { x0: 0.86, y0: 0.01, x1: 0.99, y1: 0.14 },
      { x0: 0.01, y0: 0.84, x1: 0.16, y1: 0.99 },
      { x0: 0.4, y0: 0.4, x1: 0.55, y1: 0.55 },
    ];
    for (const b of boxes) {
      const mid = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
      const { scale, x, y } = replayCamera(9, replayOrigin(mid, b));
      expect(x + scale * (b.x0 - x)).toBeGreaterThanOrEqual(-1e-9);
      expect(x + scale * (b.x1 - x)).toBeLessThanOrEqual(1 + 1e-9);
      expect(y + scale * (b.y0 - y)).toBeGreaterThanOrEqual(-1e-9);
      expect(y + scale * (b.y1 - y)).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(Math.max(x, y)).toBeLessThanOrEqual(1);
    }
    // Away from the edges it pushes in on the cell itself.
    expect(replayOrigin({ x: 0.475, y: 0.475 }, boxes[2])).toEqual({
      x: 0.475,
      y: 0.475,
    });
  });
});
