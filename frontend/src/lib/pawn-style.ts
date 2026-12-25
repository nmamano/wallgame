import { assetUrl } from "@/lib/asset-url";
import type { PlayerColor } from "@/lib/player-colors";
import {
  pawnFileName,
  type PawnLook,
} from "../../../shared/domain/pawn-styles";

/** The URL of a pawn's drawing in a player's colour. */
export const pawnSrc = (look: PawnLook, color: PlayerColor): string =>
  assetUrl(`/pawns/${pawnFileName(look, color)}`);
