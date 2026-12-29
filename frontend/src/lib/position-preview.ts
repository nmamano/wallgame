/**
 * What a puzzle page shows before its game starts: the board of one position,
 * drawn with each seat's look. Shared by the saved puzzle page (/puzzles/N)
 * and the game-position puzzle page (/puzzle/game/<id>/<ply>), so the two
 * show a position the same way.
 */
import type { BoardPawn } from "@/components/board";
import { computeLastMoves, computeLastWalls } from "@/lib/gameViewModel";
import { resolvePlayerColorPair } from "@/lib/player-colors";
import type { GameState } from "../../../shared/domain/game-state";
import { pawnId } from "../../../shared/domain/game-utils";
import { facedPawns } from "../../../shared/domain/pawn-faces";
import type {
  PlayerAppearance,
  PlayerId,
} from "../../../shared/domain/game-types";

/** The Board props for `state`, with each seat drawn in its `looks`. */
export const buildPositionPreview = (
  state: GameState,
  looks: Record<PlayerId, PlayerAppearance>,
) => {
  const colors = resolvePlayerColorPair(looks[1].pawnColor, looks[2].pawnColor);
  const pawns: BoardPawn[] = facedPawns(state, state.result).map((pawn) => ({
    ...pawn,
    id: pawnId(pawn),
    coat: looks[pawn.playerId].botCoat,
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
