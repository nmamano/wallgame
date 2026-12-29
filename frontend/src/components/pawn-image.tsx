/** @jsxImportSource react */
import { pawnSrc } from "@/lib/pawn-style";
import type { PlayerColor } from "@/lib/player-colors";
import { cn } from "@/lib/utils";
import type { PawnFace, PawnLook } from "../../../shared/domain/pawn-styles";

interface PawnImageProps {
  pawn: PawnLook;
  color: PlayerColor;
  /** Only a board gives one, and only when its file is loaded. */
  face?: PawnFace | null;
  alt: string;
  className?: string;
}

/** One pawn, as every page draws it. The caller sets the size. */
export function PawnImage({
  pawn,
  color,
  face,
  alt,
  className,
}: PawnImageProps) {
  return (
    <img
      src={pawnSrc(pawn, color, face)}
      alt={alt}
      className={cn("object-contain", className)}
      draggable={false}
    />
  );
}
