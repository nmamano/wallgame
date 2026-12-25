import type { Cell, PlayerId } from "./game-types";
import type { GameState } from "./game-state";
import { boardPawns, pawnCell } from "./pawns";
import { cellEq } from "./game-utils";
import { executableRulesFor, resolveRulePlayer } from "./variant-rules";
import {
  introWalkPlan,
  introWalkSeconds,
  type WalkTiming,
} from "./walk-animation";

/** One player's shortest walk: its hunter's cell first, its target's last. */
export interface PlayerWalk {
  playerId: PlayerId;
  cells: Cell[];
}

const PLAYERS: readonly PlayerId[] = [1, 2];

/**
 * Each player's shortest walk to a target, from the variant's capture
 * relations: in Standard each cat to the other mouse, in Classic each cat
 * to its home, in Animal Cycle the shorter of the player's two hunts (the
 * first relation wins a tie). The walk goes around the other pawns when a
 * walk as short does (Grid.shortestPath). A player with no hunt, or whose
 * targets cannot be reached, has no walk.
 */
export const playerWalks = (
  state: Pick<GameState, "grid" | "pawns" | "config">,
): PlayerWalk[] => {
  const { captureRelations } = executableRulesFor(state.config.variant);
  const pawnCells = boardPawns(state.pawns).map((p) => p.cell);
  return PLAYERS.flatMap((playerId) => {
    let best: Cell[] | null = null;
    for (const relation of captureRelations) {
      const hunter = pawnCell(
        state.pawns,
        resolveRulePlayer(relation.hunter.player, playerId),
        relation.hunter.type,
      );
      const target = pawnCell(
        state.pawns,
        resolveRulePlayer(relation.target.player, playerId),
        relation.target.type,
      );
      // A relation with explicit players (Animal Cycle) belongs to the
      // hunter's owner only.
      if (
        !hunter ||
        !target ||
        resolveRulePlayer(relation.hunter.player, playerId) !== playerId
      ) {
        continue;
      }
      const others = pawnCells.filter(
        (c) => !cellEq(c, hunter) && !cellEq(c, target),
      );
      const cells = state.grid.shortestPath(hunter, target, others);
      if (cells && (!best || cells.length < best.length)) best = cells;
    }
    return best ? [{ playerId, cells: best }] : [];
  });
};

/**
 * The opening walks: both players' walks while the game stands at its start
 * position, the first mover's first, as in the videos' opening. None after a
 * move.
 */
export const openingWalks = (
  state: Pick<GameState, "grid" | "pawns" | "config" | "turn" | "moveCount">,
): PlayerWalk[] =>
  state.moveCount !== 0
    ? []
    : playerWalks(state).sort(
        (a, b) =>
          Number(b.playerId === state.turn) - Number(a.playerId === state.turn),
      );

/** When each opening walk plays (introWalkPlan). */
export const openingWalkPlan = (walks: readonly PlayerWalk[]): WalkTiming[] =>
  introWalkPlan(walks.map((w) => ({ points: w.cells })));

/** How long the board shows the opening walks of this position. */
export const openingWalksSeconds = (
  state: Parameters<typeof openingWalks>[0],
): number => introWalkSeconds(openingWalkPlan(openingWalks(state)));

/**
 * The time from a player's connect to the page's first picture of the board,
 * when the walks start there. Measured in Chrome on 2026-12-25, a bot's move
 * held for the walks alone came up to 0.18 s too early, up to 0.44 s with the
 * CPU slowed 4 times, and up to 0.71 s with it slowed 6 times.
 */
export const BOARD_DRAW_ALLOWANCE_SECONDS = 0.8;

/**
 * How long the server holds a bot's opening move, from the player's connect
 * (game-socket.ts startOpeningWalks), so that it does not cut the walks off.
 */
export const openingMoveHoldSeconds = (
  state: Parameters<typeof openingWalks>[0],
): number => openingWalksSeconds(state) + BOARD_DRAW_ALLOWANCE_SECONDS;
