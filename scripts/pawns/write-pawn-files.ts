/**
 * Writes frontend/public/pawns/: every pawn drawing in every player colour.
 *
 *   bun run pawns:files
 *
 * Run it after a change to pawn-art.ts or to the player colours. A browser and
 * Cloudflare keep a pawn file for 30 days (server/app.ts), so a drawing that
 * changes after a release also needs a new file name (pawnFileName).
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  PLAYER_COLORS,
  colorHexMap,
} from "../../frontend/src/lib/player-colors";
import {
  BOT_COATS,
  PAWN_TYPES,
  facesOf,
  pawnFileName,
  type PawnLook,
} from "../../shared/domain/pawn-styles";
import { drawPawn } from "./pawn-art";

export const PAWNS_DIR = path.resolve(
  import.meta.dir,
  "../../frontend/public/pawns",
);

const LOOKS: readonly PawnLook[] = [
  ...PAWN_TYPES.map((type) => ({ type })),
  ...BOT_COATS.map((coat) => ({ type: "cat" as const, coat })),
];

/** The text of every pawn file, by file name. */
export const pawnFiles = (): Map<string, string> =>
  new Map(
    LOOKS.flatMap((look) =>
      [null, ...facesOf(look.type)].flatMap((face) =>
        PLAYER_COLORS.map((color) => [
          pawnFileName(look, color, face),
          `${drawPawn(look, colorHexMap[color], face)}\n`,
        ]),
      ),
    ),
  );

if (import.meta.main) {
  const files = pawnFiles();
  mkdirSync(PAWNS_DIR, { recursive: true });
  for (const name of readdirSync(PAWNS_DIR)) {
    if (!files.has(name)) rmSync(path.join(PAWNS_DIR, name));
  }
  for (const [name, text] of files) {
    writeFileSync(path.join(PAWNS_DIR, name), text);
  }
  console.log(`wrote ${files.size} files to frontend/public/pawns`);
}
