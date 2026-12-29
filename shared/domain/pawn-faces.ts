import type { GameState } from "./game-state";
import type { Cell, GameResult, Pawn, PlayerId } from "./game-types";
import { ACTIONS_PER_TURN } from "./game-utils";
import { boardPawns, pawnCell } from "./pawns";
import type { PawnFace } from "./pawn-styles";
import { executableRulesFor, resolveRulePlayer } from "./variant-rules";

/** A pawn as a board draws it: null is the calm face. */
export type FacedPawn = Pawn & { face: PawnFace | null };

/** A mouse is scared while the cat that hunts it needs so many steps or fewer. */
export const SCARED_STEPS = 3;
/** The cat can take the mouse with one normal move. */
export const HUNTING_STEPS = ACTIONS_PER_TURN;

/**
 * Everything the board draws, each pawn with its face (Nil, 2026-12-25 and
 * 2026-12-29). The site and the videos both ask here, so they cannot disagree.
 *
 * - Only a cat that really hunts a mouse in this variant scares it, and the
 *   walls count: a cat behind a wall can be far away.
 * - A cat on its target has won, also when the mouse walked into it. The mouse
 *   is caught.
 * - `result` is the game's, and only for its LAST position: a rewind has none
 *   (a state of buildHistoryState never has one). Its winner's cat is happy,
 *   also after a resignation or on time. The loser's cat keeps the face of the
 *   position, and nobody is caught by a result alone.
 *
 * Give it the played position. A move that is only planned changes no face:
 * the other player does not see it.
 */
export const facedPawns = (
  { grid, pawns, config }: Pick<GameState, "grid" | "pawns" | "config">,
  result: GameResult | undefined,
): FacedPawn[] => {
  const winner = result?.winner;
  const faces = new Map<string, PawnFace>();
  const key = (playerId: PlayerId, type: Pawn["type"]) => `${playerId}${type}`;

  for (const { hunter, target } of executableRulesFor(config.variant)
    .captureRelations) {
    if (hunter.type !== "cat") continue;
    for (const player of [1, 2] as const) {
      const catPlayer = resolveRulePlayer(hunter.player, player);
      const targetPlayer = resolveRulePlayer(target.player, player);
      const cat = pawnCell(pawns, catPlayer, "cat");
      const goal = pawnCell(pawns, targetPlayer, target.type);
      if (!cat || !goal) continue;
      const steps = stepsTo(grid, cat, goal);
      // Both cats can stand on their mice after one move. Its player has won.
      const wins = steps === 0 && (!winner || winner === catPlayer);
      if (wins) faces.set(key(catPlayer, "cat"), "happy");
      if (target.type !== "mouse") continue;
      if (wins) faces.set(key(targetPlayer, "mouse"), "caught");
      else if (steps <= SCARED_STEPS) {
        faces.set(key(targetPlayer, "mouse"), "scared");
        if (steps <= HUNTING_STEPS) faces.set(key(catPlayer, "cat"), "hunting");
      }
    }
  }
  if (winner) faces.set(key(winner, "cat"), "happy");

  return boardPawns(pawns).map((pawn) => ({
    ...pawn,
    face: faces.get(key(pawn.playerId, pawn.type)) ?? null,
  }));
};

/** No way at all is far away. Grid.distance says -1 for it. */
const stepsTo = (grid: GameState["grid"], from: Cell, to: Cell): number => {
  const steps = grid.distance(from, to);
  return steps < 0 ? Infinity : steps;
};
