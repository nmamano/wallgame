/**
 * A bot's configured looks (its listing's `appearance`) as a seat
 * appearance: the look the bot's seat gets in a game. Shared by the server,
 * which stores it with the game, and the pages that show the bot before the
 * game starts.
 */
import type { BotAppearance } from "../contracts/custom-bot-protocol";
import type { PlayerAppearance } from "./game-types";
import { botCoatOf } from "./pawn-styles";

export const mapBotAppearance = (
  appearance: BotAppearance | undefined,
): PlayerAppearance => {
  const color = appearance?.color?.trim();
  const botCoat = botCoatOf(appearance?.catStyle);
  return {
    ...(color ? { pawnColor: color } : {}),
    ...(botCoat ? { botCoat } : {}),
  };
};
