/**
 * The camera around a move's landing (C101; Nil, 2026-12-15, on
 * v-2026-12-15-2 at 10 s: "the video zooms out suddenly, and the wall
 * appears at the same time ... it'd be better if these two were sequential
 * and not simultaneous"). A camera move and a move's walls are never at the
 * same moment: the camera settles for CAMERA_SETTLE_SECONDS, then the move
 * lands; or the move lands, and the camera moves CAMERA_SETTLE_SECONDS
 * later at the earliest.
 *
 * Pure: the renderer (render-game-video.mjs) shoots these frames, one
 * entry a frame; the move lands after the last frame of a list that ends
 * before a landing, and on the first frame of a list that starts at one.
 */

export const easeOut = (x) => 1 - Math.pow(1 - x, 3);
export const easeInOut = (x) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;

/** A still camera on the whole board, or on the zoom, around a landing. */
export const CAMERA_SETTLE_SECONDS = 0.3;

const framesOf = (seconds, fps) => Math.round(seconds * fps);

/**
 * A freeze before the move of its ply: the position before the move goes
 * grey as the camera pushes in to `scale` over `push` s, holds `hold` s,
 * goes back out over `out` s as the grey fades, and the whole board settles
 * in colour; then the move lands (it used to cut in, zoomed out, on the
 * frame after the hold).
 * `settle`: how long, when the move needs more (a hand brings its walls).
 * @returns {{ phase: "push" | "hold" | "out" | "settle", t: number, scale: number, fade: number }[]}
 *   `t` seconds into the freeze; `fade` 0 = the freeze's full grey, 1 = none.
 */
export function freezeCamera({
  scale,
  push,
  hold,
  out,
  fps,
  settle = CAMERA_SETTLE_SECONDS,
}) {
  const frames = [];
  const pushHold = framesOf(push + hold, fps);
  for (let i = 0; i < pushHold; i += 1) {
    const t = i / fps;
    frames.push({
      phase: t < push ? "push" : "hold",
      t,
      scale: 1 + (scale - 1) * easeOut(Math.min(1, t / push)),
      fade: 0,
    });
  }
  const outFrames = framesOf(out, fps);
  for (let i = 0; i < outFrames; i += 1) {
    const x = easeInOut((i + 1) / outFrames);
    frames.push({
      phase: "out",
      t: (pushHold + i) / fps,
      scale: scale - (scale - 1) * x,
      fade: x,
    });
  }
  const settleFrames = framesOf(settle, fps);
  for (let i = 0; i < settleFrames; i += 1) {
    frames.push({
      phase: "settle",
      t: (pushHold + outFrames + i) / fps,
      scale: 1,
      fade: 1,
    });
  }
  return frames;
}

/** The replay ending's push: over how many seconds, and into what scale. */
export const REPLAY_PUSH = { seconds: 1.4, scale: 2.1 };

/**
 * The point a replay ending's camera pushes in on: `at`, the cell of the
 * last move, moved as little as it must so that the whole of `box`, the
 * catch, is on the board as the push ends (at an edge it was cut).
 * @param {{ x: number, y: number }} at
 * @param {{ x0: number, y0: number, x1: number, y1: number }} box
 */
export const replayOrigin = (at, box) => {
  const s = REPLAY_PUSH.scale;
  const hold = (
    /** @type {number} */ o,
    /** @type {number} */ from,
    /** @type {number} */ to,
  ) =>
    Math.min(
      1,
      Math.max(0, (s * to - 1) / (s - 1), Math.min(o, (s * from) / (s - 1))),
    );
  return { x: hold(at.x, box.x0, box.x1), y: hold(at.y, box.y0, box.y1) };
};

/**
 * The camera of a replay ending, `t` seconds into it: it pushes in on `at`
 * (replayOrigin) and stays. In the form of a frame's `zoom`, so
 * what is measured (overlays.mjs boxOnScreen) is what the stage draws.
 * @param {number} t
 * @param {{ x: number, y: number }} at
 * @returns {{ scale: number, x: number, y: number }}
 */
export const replayCamera = (t, at) => ({
  scale:
    1 +
    (REPLAY_PUSH.scale - 1) *
      easeInOut(Math.max(0, Math.min(1, t / REPLAY_PUSH.seconds))),
  x: at.x,
  y: at.y,
});

/**
 * A lead zoom's push before its move: the camera pushes in to `scale` over
 * `push` s on the position before the move, and holds still there; then the
 * move lands inside the zoom (Nil, 2026-10-26: "the bye right as it moves").
 * `settle` as in freezeCamera.
 * @returns {{ phase: "push" | "settle", scale: number }[]}
 */
export function leadPushCamera({
  scale,
  push,
  fps,
  settle = CAMERA_SETTLE_SECONDS,
}) {
  const frames = [];
  const pushFrames = framesOf(push, fps);
  for (let i = 0; i < pushFrames; i += 1) {
    frames.push({
      phase: "push",
      scale: 1 + (scale - 1) * easeOut((i + 1) / pushFrames),
    });
  }
  const settleFrames = framesOf(settle, fps);
  for (let i = 0; i < settleFrames; i += 1) {
    frames.push({ phase: "settle", scale });
  }
  return frames;
}

/**
 * An explain's landing inside its build-up zoom: the move lands with the
 * camera still at `scale`; the camera holds CAMERA_SETTLE_SECONDS, goes
 * back out over `out` s, and stays out for the rest of `frames` (it used to
 * start going out on the landing's own frame).
 * @returns {number[]} the camera's scale on each landing frame
 */
export function buildLandingScales({ scale, frames, out, fps }) {
  const settle = framesOf(CAMERA_SETTLE_SECONDS, fps);
  const outFrames = Math.max(1, Math.min(framesOf(out, fps), frames - settle));
  return Array.from({ length: frames }, (_, i) =>
    i < settle
      ? scale
      : 1 +
        (scale - 1) * (1 - easeOut(Math.min(1, (i + 1 - settle) / outFrames))),
  );
}

/**
 * The seconds an event zoom waits after its move's landing, so the walls
 * land before the camera moves: none when the race tick or an earlier event
 * already took that long.
 */
export function zoomWaitAfterLanding({ landedAt, now }) {
  return Math.max(0, landedAt + CAMERA_SETTLE_SECONDS - now);
}
