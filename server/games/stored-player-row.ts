/**
 * How a finished game's seat becomes its game_players columns, with no
 * database attached: the outcome rank and the stored appearance, and a bot's
 * configured looks as a seat appearance.
 *
 * Shared by the writer (persistence.ts, the bot game route) and the lab games
 * for the daily videos (board task 6ce83035), which build a game's stored rows
 * on the 4090 with no database and must store a seat exactly as the site does.
 */
import type { BotAppearance } from "../../shared/contracts/custom-bot-protocol";
import type {
  PlayerAppearance,
  PlayerId,
} from "../../shared/domain/game-types";

export const buildOutcomeRank = (
  winner: PlayerId | undefined,
  playerId: PlayerId,
): number => {
  if (!winner) {
    return 1;
  }
  return winner === playerId ? 1 : 2;
};

export const normalizeAppearance = (
  appearance: PlayerAppearance | undefined,
): {
  pawnColor: string;
  dogSkin: string;
  catSkin: string;
  mouseSkin: string;
  elephantSkin: string;
  homeSkin: string;
} => {
  const pawnColor = appearance?.pawnColor?.trim();
  const dogSkin = appearance?.dogSkin?.trim();
  const catSkin = appearance?.catSkin?.trim();
  const mouseSkin = appearance?.mouseSkin?.trim();
  const elephantSkin = appearance?.elephantSkin?.trim();
  const homeSkin = appearance?.homeSkin?.trim();

  return {
    pawnColor: pawnColor && pawnColor.length > 0 ? pawnColor : "default",
    dogSkin: dogSkin && dogSkin.length > 0 ? dogSkin : "default",
    catSkin: catSkin && catSkin.length > 0 ? catSkin : "default",
    mouseSkin: mouseSkin && mouseSkin.length > 0 ? mouseSkin : "default",
    elephantSkin:
      elephantSkin && elephantSkin.length > 0 ? elephantSkin : "default",
    homeSkin: homeSkin && homeSkin.length > 0 ? homeSkin : "default",
  };
};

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
