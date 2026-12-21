/**
 * A bot's configured looks (its listing's `appearance`) as a seat
 * appearance: the look the bot's seat gets in a game. Shared by the server,
 * which stores it with the game, and the puzzle page, which shows the
 * board before the game starts.
 */
import type { BotAppearance } from "../contracts/custom-bot-protocol";
import type { PlayerAppearance } from "./game-types";

export const mapBotAppearance = (
  appearance: BotAppearance | undefined,
): PlayerAppearance => {
  if (!appearance) {
    return {};
  }

  const result: PlayerAppearance = {};
  const color = appearance.color?.trim();
  const dogSkin = appearance.dogStyle?.trim();
  const catSkin = appearance.catStyle?.trim();
  const mouseSkin = appearance.mouseStyle?.trim();
  const elephantSkin = appearance.elephantStyle?.trim();
  const homeSkin = appearance.homeStyle?.trim();

  if (color) result.pawnColor = color;
  if (dogSkin) result.dogSkin = dogSkin;
  if (catSkin) result.catSkin = catSkin;
  if (mouseSkin) result.mouseSkin = mouseSkin;
  if (elephantSkin) result.elephantSkin = elephantSkin;
  if (homeSkin) result.homeSkin = homeSkin;

  return result;
};
