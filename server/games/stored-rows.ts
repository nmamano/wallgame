/**
 * How a finished game becomes its stored columns, with no database attached:
 * the clocks game_details keeps, each seat's outcome rank and stored
 * appearance, and a bot's configured looks as a seat appearance.
 *
 * Shared by the writer (persistence.ts, the bot game route) and the lab games
 * for the daily videos (board task 6ce83035), which build a game's stored rows
 * on the 4090 with no database and must store a game exactly as the site does.
 */
import type { BotAppearance } from "../../shared/contracts/custom-bot-protocol";
import type { StoredGameClocks } from "../../shared/contracts/game-clocks";
import type { GameState } from "../../shared/domain/game-state";
import type {
  PlayerAppearance,
  PlayerId,
} from "../../shared/domain/game-types";

/**
 * The clocks a finished live game writes to game_details.clocks, or null (the
 * replay then shows no time) if a move lacks its clock. Never throws: a
 * display column must not cost the game its record, rating or match score.
 */
export const buildStoredGameClocks = (
  gameId: string,
  state: GameState,
): StoredGameClocks | null => {
  const afterMove: StoredGameClocks["afterMove"] = [];
  for (const entry of state.history) {
    if (!entry.timeLeftSeconds) {
      console.error(
        `Game ${gameId}: move ${entry.index} has no clock; storing no clocks`,
      );
      return null;
    }
    afterMove.push(entry.timeLeftSeconds);
  }
  return { afterMove, final: [state.timeLeft[1], state.timeLeft[2]] };
};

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
