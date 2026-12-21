/**
 * What a puzzle page shows before its game starts: the board of one position,
 * drawn with each seat's look. Shared by the saved puzzle page (/puzzles/N)
 * and the game-position puzzle page (/puzzle/game/<id>/<ply>), so the two
 * show a position the same way.
 */
import type { BoardPawn } from "@/components/board";
import { computeLastMoves, computeLastWalls } from "@/lib/gameViewModel";
import { normalizeBoardPawnStyle } from "@/lib/pawn-style";
import { resolvePlayerColorPair } from "@/lib/player-colors";
import type { GameState } from "../../../shared/domain/game-state";
import { pawnId } from "../../../shared/domain/game-utils";
import type {
  PlayerAppearance,
  PlayerId,
} from "../../../shared/domain/game-types";

const skinOf = (look: PlayerAppearance, type: BoardPawn["type"]) =>
  normalizeBoardPawnStyle(
    type === "cat"
      ? look.catSkin
      : type === "mouse"
        ? look.mouseSkin
        : type === "dog"
          ? look.dogSkin
          : type === "elephant"
            ? look.elephantSkin
            : look.homeSkin,
  );

/** The Board props for `state`, with each seat drawn in its `looks`. */
export const buildPositionPreview = (
  state: GameState,
  looks: Record<PlayerId, PlayerAppearance>,
) => {
  const colors = resolvePlayerColorPair(looks[1].pawnColor, looks[2].pawnColor);
  const pawns: BoardPawn[] = state.getPawns().map((pawn) => ({
    ...pawn,
    id: pawnId(pawn),
    pawnStyle: skinOf(looks[pawn.playerId], pawn.type),
    visualPlayerId: pawn.playerId,
  }));
  const walls = state.grid
    .getWalls()
    .map((wall) => ({ ...wall, state: "placed" as const }));
  return {
    colors,
    pawns,
    walls,
    lastMoves: computeLastMoves(state, colors) ?? undefined,
    lastWalls: computeLastWalls(state, colors) ?? undefined,
  };
};
