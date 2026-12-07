/**
 * Variety in the seats' pawn skins (Nil, 2026-12-07, C96: "always make the
 * cat and mouse avatars different for the two players. You can add variety
 * from video to video"). The list's `skins` (edl.mjs) sets each seat's cat
 * and mouse; the renderer's lint stops two seats with one skin. This warns
 * when a seat's pair is the pair of a seat in the last video made, so the
 * director picks another.
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SKIN_PIECES, SKIN_SEATS } from "../edl.mjs";

/** The site's pawn files (frontend/public/pawns/<piece>/). */
export const PAWN_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../frontend/public/pawns",
);

/**
 * The skins of a list that name no file the site ships, as
 * "skins.red.cat cat999.svg": the page would draw the default skin.
 */
export const missingSkinFiles = (edl, dir = PAWN_DIR) =>
  SKIN_SEATS.flatMap((seat) =>
    SKIN_PIECES.filter((piece) => edl?.skins?.[seat]?.[piece])
      .filter(
        (piece) => !existsSync(resolve(dir, piece, edl.skins[seat][piece])),
      )
      .map((piece) => `skins.${seat}.${piece} ${edl.skins[seat][piece]}`),
  );

/** The seats' pairs a list sets: ["cat3.svg+mouse20.svg", ...]. */
const pairsOf = (edl) =>
  SKIN_SEATS.flatMap((seat) => {
    const pick = edl?.skins?.[seat];
    if (!pick || !SKIN_PIECES.some((p) => pick[p])) return [];
    return [SKIN_PIECES.map((p) => pick[p] ?? "-").join("+")];
  });

/**
 * One warning for each seat pair of `edl` that a seat of the last video
 * made (`last`: { id, edl } or null) also showed.
 */
export const skinRepeatNotes = (edl, last) => {
  if (!last) return [];
  const before = pairsOf(last.edl);
  return pairsOf(edl)
    .filter((pair) => before.includes(pair))
    .map(
      (pair) =>
        `WARNING: the skins ${pair.replace("+", " and ")} are a seat's pair in the last video (${last.id}): vary the pairs from video to video (C96)`,
    );
};
