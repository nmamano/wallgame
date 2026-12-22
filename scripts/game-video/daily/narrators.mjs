/**
 * Variety in the narrator's voice (Nil, 2026-12-22, ask 037b1f53: "if there
 * are various models, you can try different ones for variety on the
 * videos"). The list's `narrator` (edl.mjs) names the voice; this warns
 * when the last narrated video had the same one, so the director takes the
 * next (narration.mjs PHONON_VOICES has their order).
 */
import { narratorOf } from "../narration.mjs";
import { videoMade } from "./sounds.mjs";

/**
 * The warning for a list whose voice is the one of the last narrated video
 * made of `items`, `exceptId` (the list's own item) left out; [] for none.
 * @param {{ narration?: unknown[], narrator?: string }} edl
 */
export const narratorRepeatNotes = (edl, items, exceptId) => {
  if (!edl.narration) return [];
  const last = items
    .filter(
      (it) =>
        it.id !== exceptId &&
        it.render?.finishedAt &&
        it.render.narration &&
        videoMade(it),
    )
    .sort((a, b) => (a.render.finishedAt < b.render.finishedAt ? 1 : -1))[0];
  const { voice } = narratorOf(edl.narrator);
  return last?.render.narration.voice === voice
    ? [
        `WARNING: the narrator ${voice} also speaks in the last narrated video (${last.id}): take the next voice (C108)`,
      ]
    : [];
};
