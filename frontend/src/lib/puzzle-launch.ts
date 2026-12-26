/**
 * Starting a puzzle against the bot: what the listing's Play, the puzzle page's
 * Play, a daily video's puzzle and Retry share. Only a
 * player's click calls it: opening a page never starts a game, so a crawler
 * or a link preview never does (board 19cf289c).
 */
import { fetchBots, launchPuzzle } from "@/lib/api";
import { ApiError } from "@/lib/api-error";
import { BOTS_DOWN_MESSAGE } from "@/lib/bots-availability";
import { saveGameHandshake } from "@/lib/game-session";
import type { SettingsState } from "@/hooks/use-settings";
import type { SavedPuzzle } from "../../../shared/contracts/puzzles";
import type { ListedBot } from "../../../shared/contracts/custom-bot-protocol";
import { NEW_GAMES_PAUSED_CODE } from "../../../shared/contracts/games";
import type {
  PlayerAppearance,
  Variant,
} from "../../../shared/domain/game-types";

/** The offer when no bot can play a puzzle that has an authored line. */
export const WITHOUT_BOT = {
  button: "Solve without the bot",
  note: "Only the moves of the written solution are accepted.",
};

/** The player's own look, from their settings: what their seat gets. */
export const hostAppearanceFrom = (
  settings: SettingsState,
): PlayerAppearance => ({
  pawnColor: settings.pawnColor,
});

/**
 * The puzzle bot for a board, for a page that has not asked yet. Throws a sentence
 * for the player; right after a restart of the server, the pause (start-when-open.ts).
 */
export const findPuzzleBot = async (board: {
  variant: Variant;
  boardWidth: number;
  boardHeight: number;
}): Promise<ListedBot> => {
  const { bots, officialBots, botsAreStarting } = await fetchBots({
    variant: board.variant,
    randomStart: false,
    boardWidth: board.boardWidth,
    boardHeight: board.boardHeight,
    placement: "puzzle",
  });
  // The puzzle bot, not merely one of ours - see use-puzzle-playback.ts.
  const bot = bots.find(
    (one) => one.isAnalysisBot && one.placement === "puzzle",
  );
  if (bot) return bot;
  if (botsAreStarting)
    throw new ApiError(
      "The bots are not back yet.",
      503,
      NEW_GAMES_PAUSED_CODE,
    );
  // The status of the server's own "no such bot": a wait that has begun goes on.
  throw new ApiError(
    officialBots === "away"
      ? BOTS_DOWN_MESSAGE
      : "PuzzleBot is offline right now. Try again in a few minutes.",
    404,
  );
};

/**
 * Create the game on the server and keep its seat credentials for the game
 * page. Returns the game id to navigate to. Throws when the server or the
 * network refuses; no game exists then.
 */
export const launchSavedPuzzle = async ({
  puzzle,
  bot,
  settings,
}: {
  puzzle: SavedPuzzle;
  bot: ListedBot;
  settings: SettingsState;
}): Promise<string> => {
  const ref = { kind: "saved", puzzleId: puzzle.id } as const;
  // S-P1: server-authoritative launch - the server derives config, seat,
  // and the bot's lead-in move from the puzzle row.
  const response = await launchPuzzle({
    botId: bot.id,
    ref,
    hostDisplayName: settings.displayName,
    hostAppearance: hostAppearanceFrom(settings),
  });
  saveGameHandshake({
    gameId: response.gameId,
    token: response.token,
    socketToken: response.socketToken,
    role: response.role,
    playerId: response.playerId,
    shareUrl: response.shareUrl,
    puzzle: { ref, name: puzzle.displayName },
  });
  return response.gameId;
};
