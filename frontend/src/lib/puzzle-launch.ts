/**
 * Starting a saved puzzle against a bot: one function for the two places a
 * player does it, the listing's Play and the puzzle page's Play. Only a
 * player's click calls it: opening a page never starts a game, so a crawler
 * or a link preview never does (board 19cf289c).
 */
import { launchPuzzle } from "@/lib/api";
import { saveGameHandshake } from "@/lib/game-session";
import type { SettingsState } from "@/hooks/use-settings";
import type { SavedPuzzle } from "../../../shared/contracts/puzzles";
import type { ListedBot } from "../../../shared/contracts/custom-bot-protocol";
import type { PlayerAppearance } from "../../../shared/domain/game-types";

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
