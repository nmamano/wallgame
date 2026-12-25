/**
 * Variety in the seats' cats (Nil, 2026-12-07, C96: "always make the cat and
 * mouse avatars different for the two players. You can add variety from video
 * to video"). The list's `skins` (edl.mjs) sets each seat's cat; the
 * renderer's lint stops two seats with one cat. This warns when a seat's pick
 * is a pick of the last video made, so the director picks another.
 */
import { SKIN_SEATS } from "../edl.mjs";

/** The cats a list picks: ["easy", ...]. */
const catsOf = (edl) =>
  SKIN_SEATS.flatMap((seat) => edl?.skins?.[seat]?.cat ?? []);

/**
 * One warning for each cat that `edl` picks and that the list of the last
 * video made (`last`: { id, edl } or null) picked too. The plain cat is no
 * pick: it is what a person's seat shows.
 */
export const skinRepeatNotes = (edl, last) => {
  const before = catsOf(last?.edl);
  return catsOf(edl)
    .filter((cat) => cat !== "default" && before.includes(cat))
    .map(
      (cat) =>
        `WARNING: the ${cat} cat is a seat's pick in the last video too (${last.id}): vary the cats from video to video (C96)`,
    );
};
