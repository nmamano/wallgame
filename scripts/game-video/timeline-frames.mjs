/**
 * The video's frame at a second: the nearest one, and a half goes up. A pace
 * of 0.55 s is 16.5 frames, so many images start on a half, and a sum of many
 * parts of 1/30 s ends a hair under or over it: 92.49999999999999 is the same
 * moment as 92.5. Everything that puts a second of the video on a frame uses
 * this, or two of them can disagree by one frame.
 * @param {number} seconds
 * @param {number} fps
 */
export const frameAt = (seconds, fps) => Math.round(seconds * fps + 1e-6);

/**
 * Convert timed timeline items to exact cumulative CFR frame ranges. With
 * `sample`, a draft at a lower rate than the timeline was made for: an item
 * that gets no frame is left out (it is never shot), not an error.
 */
export function allocateFrameRanges(timeline, fps, { sample = false } = {}) {
  const ranges = [];
  let endFrame = 0;
  let seconds = 0;
  for (const [timelineIndex, item] of timeline.entries()) {
    seconds += item.seconds;
    const targetEndFrame = frameAt(seconds, fps);
    if (targetEndFrame <= endFrame) {
      if (sample) continue;
      throw new Error(`timeline item ${timelineIndex} has zero frames`);
    }
    ranges.push({
      timelineIndex,
      kind: item.kind,
      ply: item.ply,
      startFrame: endFrame,
      endFrame: targetEndFrame,
      source: item.file,
    });
    endFrame = targetEndFrame;
  }
  return ranges;
}

/**
 * How long a ply rests after its EDL events: until its pace is used up,
 * counted from the move's landing, and never less than `minRest` (the
 * effects' own rest). An event that runs past the pace (an explain, a
 * mark) keeps its own time and gets only `minRest`. v-2026-10-30-10's
 * ply 12 held 0.6 s of its 1.6 s, because its only event was a sound and
 * the rest ignored the pace (its vet, 2026-10-30).
 * @param {{ landedAt: number, pace: number, now: number, minRest: number }} t seconds
 */
export function restAfterEvents({ landedAt, pace, now, minRest }) {
  return Math.max(minRest, landedAt + pace - now);
}

/**
 * How long a ply still holds for the clip that a pawn emotes on it: to the
 * clip's end, and then the time that the next move's hand needs (`least`, 0
 * with no hand), in whole frames. A clip that ended in the ply's own rest
 * leaves the hand only what is left of that rest, so the ply holds for the
 * remainder (VR1 238 N2).
 * @param {{ end: number, now: number, least: number, fps: number }} t seconds
 */
export function holdAfterClip({ end, now, least, fps }) {
  const frames = Math.ceil((end + least - now) * fps - 1e-6);
  return Math.max(0, frames) / fps;
}

/** Beats of a ply that show the race's new numbers themselves. */
const SHOWS_NEW_NUMBERS = ["explain", "flashback", "path"];
/**
 * Whether the race counter keeps the old numbers as a move lands, until the
 * ply's `race` event: then the number changes in the flash, and the viewer
 * sees it change (Wall Game Director, 2026-12-21: on lab-2026-12-21-18's ply
 * 15 the walls landed, the counter went 1 to 5 at once, and the flash 1.9 s
 * later marked a 5 that was there already). Not when a beat before the flash
 * shows the new numbers itself (an explain, a flashback, a drawn walk), or
 * an overlay reads the counter (`overlayReadsCounter`): the two would
 * disagree. A lead path is drawn before the move, so it does not count.
 * @param {{
 *   events: { kind: string, lead?: boolean }[],
 *   overlayReadsCounter: boolean,
 * }} ply the ply's EDL events, in list order
 */
export function raceWaitsForFlash({ events, overlayReadsCounter }) {
  const flash = events.findIndex((e) => e.kind === "race");
  if (flash < 0 || overlayReadsCounter) return false;
  // An explain and a flashback play as the move lands, wherever they are
  // in the list; a path plays in its place.
  return !events.some(
    (e, i) =>
      SHOWS_NEW_NUMBERS.includes(e.kind) &&
      !(e.kind === "path" && (e.lead || i > flash)),
  );
}

/**
 * The second a caption first shows, at or after its ply's landing: the time
 * from which the viewer can read it. A payoff can wait for its number (an
 * explain, a race flash), so it is read from the images, not from the
 * landing (Video Reviewer 1, review 229). A cold open can show it before
 * the video starts; that does not count. `landedAt` when no image shows it.
 * @param {{
 *   images: { seconds: number, caption?: string }[],
 *   text: string,
 *   landedAt: number,
 * }} caption the images in the video's order
 */
export function captionShowsAt({ images, text, landedAt }) {
  let at = 0;
  for (const { seconds, caption } of images) {
    if (caption === text && at + seconds > landedAt + 1e-6) {
      return Math.max(at, landedAt);
    }
    at += seconds;
  }
  return landedAt;
}

/**
 * RESULT.timeline: when each move, EDL event and sound happens in the
 * output MP4, in seconds from its first frame, to 0.01 s. The daily app
 * copies it into the render record and builds the event strips on it.
 *
 * A move and an event start on a frame, so their seconds are snapped to the
 * frame allocateFrameRanges gives them (frameAt). A sound starts
 * at its exact second in the mix, so it is only rounded.
 *
 * - moves: [{ ply, at }]: `at` is the first frame that shows the position
 *   after the move. The board does not slide, so a move has one time.
 * - events: [{ index, ply, kind, start, end }]: `index` is the event's place
 *   in edl.events; `end` is the first frame after it (a "sound" event has
 *   no frames, so its end is its start). A freeze and a lead zoom start
 *   before their move's `at`.
 * - sounds: [{ name, role, start, event }], in time order: every cue the mix
 *   holds. `name` is the sound's own name ("pawn", "wall", "seeya-3",
 *   "vs-b-riser", a music slug); `role` is "move", "cold-open" (the click
 *   of the cold open's move, which is not in `moves`), "event", "vs",
 *   "finish", "shake", "win" or "music"; `event` is the edl.events index of
 *   an "event" sound, else null.
 *
 * @param {{
 *   moves: { ply: number, at: number }[],
 *   events: { index: number, ply: number, kind: string, start: number, end: number }[],
 *   sounds: { name: string, role: string, start: number, event: number | null }[],
 *   fps: number,
 * }} input
 */
export function videoTimeline({ moves, events, sounds, fps }) {
  const onFrame = (t) => Number((frameAt(t, fps) / fps).toFixed(2));
  return {
    moves: moves.map(({ ply, at }) => ({ ply, at: onFrame(at) })),
    events: [...events]
      .sort((a, b) => a.index - b.index)
      .map(({ index, ply, kind, start, end }) => ({
        index,
        ply,
        kind,
        start: onFrame(start),
        end: onFrame(end),
      })),
    sounds: [...sounds]
      .sort((a, b) => a.start - b.start)
      .map(({ name, role, start, event }) => ({
        name,
        role,
        start: Number(start.toFixed(2)),
        event,
      })),
  };
}
