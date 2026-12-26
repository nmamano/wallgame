/**
 * A finished turn, from the moment the player made it until the server's board
 * shows it or shows that it can never be played (a7a9b402). The connection can
 * break before, during and just after its sending, and the page cannot know which.
 * So it asks no flag of its own: the server's next state decides.
 */
import type { LiveGameState } from "../../../shared/contracts/websocket-messages";
import type { Move } from "../../../shared/domain/game-types";
import { moveToStandardNotation } from "../../../shared/domain/standard-notation";

export interface KeptMove {
  move: Move;
  /** The position it was made for (LiveGameState). */
  positionId: number;
  /** Its place in the history, and how it stands there, when it is played. */
  index: number;
  notation: string;
  /** On some connection. If the server heard it, nobody knows yet. */
  wasSent: boolean;
}

export const keepMove = (move: Move, state: LiveGameState): KeptMove => ({
  move,
  positionId: state.positionId,
  index: state.moveCount,
  notation: moveToStandardNotation(move, state.config.boardHeight),
  wasSent: false,
});

/** What `state` says about the move. "open": it can still be played. */
export const fateOf = (
  { positionId, index, notation }: KeptMove,
  state: LiveGameState,
): "open" | "played" | "dropped" => {
  if (state.positionId === positionId && state.status === "playing")
    return "open";
  return state.history[index]?.notation === notation ? "played" : "dropped";
};
