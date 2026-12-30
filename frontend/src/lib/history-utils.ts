import {
  GameState,
  type MoveInHistory,
} from "../../../shared/domain/game-state";
import type {
  GameConfiguration,
  GameResult,
  PlayerId,
} from "../../../shared/domain/game-types";
import { clonePawns } from "../../../shared/domain/pawns";

interface BuildHistoryStateOptions {
  config: GameConfiguration;
  historyEntries: MoveInHistory[];
  cursor: number;
}

const nextTurnAfter = (
  moveIndex: number,
  initialPlayer: PlayerId,
): PlayerId => {
  // moveIndex is 1-based, matching GameState.moveCount snapshots
  return moveIndex % 2 === 0 ? initialPlayer : initialPlayer === 1 ? 2 : 1;
};

export function buildHistoryState({
  config,
  historyEntries,
  cursor,
}: BuildHistoryStateOptions): GameState | null {
  if (cursor === null || cursor < -1) {
    return null;
  }

  if (cursor >= historyEntries.length) {
    return null;
  }

  const snapshot = new GameState(config, 0);
  const initialPlayer = snapshot.turn;

  if (cursor === -1) {
    snapshot.history = [];
    snapshot.moveCount = 0;
    return snapshot;
  }

  const entry = historyEntries[cursor];
  if (!entry) {
    return null;
  }

  snapshot.grid = entry.grid.clone();
  snapshot.pawns = clonePawns(entry.pawns);
  // With no recorded clock the snapshot keeps the starting time; the timers
  // show none for such a game (hasRecordedClocks).
  if (entry.timeLeftSeconds) {
    snapshot.timeLeft = {
      1: entry.timeLeftSeconds[0],
      2: entry.timeLeftSeconds[1],
    };
  }
  snapshot.turn = nextTurnAfter(entry.index, initialPlayer);
  snapshot.actionsRemaining = 2;
  snapshot.previousPawnPosition = undefined;
  snapshot.moveCount = entry.index;
  snapshot.history = historyEntries.slice(0, cursor + 1);
  snapshot.status = "playing";
  snapshot.result = undefined;
  snapshot.lastMoveTime = 0;

  return snapshot;
}

/**
 * The game's result at the shown position: only the last one has it, also when
 * a link or the arrows set the cursor there. A state of buildHistoryState never
 * says it.
 */
export const resultAtCursor = (
  { result, history }: Pick<GameState, "result" | "history">,
  cursor: number | null,
): GameResult | undefined =>
  cursor === null || cursor >= history.length - 1 ? result : undefined;
