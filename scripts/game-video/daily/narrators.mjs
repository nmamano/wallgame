/**
 * One narrator speaks in every new video (Nil, 2026-12-27, of Sulafat: "keep
 * it as the voice of the videos going forward"). A list with another voice,
 * as those made before that day, still renders; the app warns when one is
 * directed.
 */
import { NEW_NARRATOR, narratorOf } from "../narration.mjs";

/**
 * The warning for a narrated list with another voice than NEW_NARRATOR; []
 * for none.
 * @param {{ narration?: unknown[], narrator?: string }} edl
 */
export const narratorNotes = (edl) =>
  edl.narration && edl.narrator !== NEW_NARRATOR
    ? [
        `WARNING: the narrator is ${narratorOf(edl.narrator).voice}: every new video has ${NEW_NARRATOR} (Nil, 2026-12-27)`,
      ]
    : [];
