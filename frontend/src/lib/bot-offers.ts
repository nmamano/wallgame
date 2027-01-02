import type { GameConfiguration } from "../../../shared/domain/game-types";
import type {
  ListedBot,
  OfficialBotsStatus,
  RecommendedBotEntry,
} from "../../../shared/contracts/custom-bot-protocol";
import { BOTS_DOWN_MESSAGE } from "./bots-availability";

/** What a player chooses about a bot game. Such a game is untimed and unrated. */
export type BotGameSetup = Pick<
  GameConfiguration,
  "variant" | "randomStart" | "boardWidth" | "boardHeight"
>;

/** The setup of every game that starts from the home page. */
export const HOME_BOT_GAME: BotGameSetup = {
  variant: "standard",
  randomStart: true,
  boardWidth: 8,
  boardHeight: 8,
};

/** A bot game that one tap starts: this bot, at this board size. */
export type BotOffer = RecommendedBotEntry;

/** One key per offer: a bot can be offered at several board sizes. */
export const botOfferKey = ({ bot, boardWidth, boardHeight }: BotOffer) =>
  `${bot.id} ${boardWidth}x${boardHeight}`;

/**
 * The bots that get a card: the site's own bots that play this setup, in the
 * server's order (gentlest first).
 */
export const officialBotOffers = (
  matching: readonly ListedBot[],
  { boardWidth, boardHeight }: BotGameSetup,
): BotOffer[] =>
  matching
    .filter((bot) => bot.isOfficial)
    .map((bot) => ({ bot, boardWidth, boardHeight }));

/**
 * Every bot game on offer that has no card: the other bots that play this
 * setup, then the bots at the board sizes that are recommended for them. A bot
 * with a card gets a row for each recommended size that is not the chosen one.
 *
 * The phone app lists no bot of a stranger: its name has passed no filter, and the
 * stores want one (shown-name.ts).
 */
export const otherBotOffers = (
  matching: readonly ListedBot[],
  recommended: readonly RecommendedBotEntry[],
  setup: BotGameSetup,
  isApp: boolean,
): BotOffer[] => {
  const { boardWidth, boardHeight } = setup;
  const cards = new Set(officialBotOffers(matching, setup).map(botOfferKey));
  const offers = new Map<string, BotOffer>();
  for (const offer of [
    ...matching.map((bot) => ({ bot, boardWidth, boardHeight })),
    ...recommended,
  ]) {
    const key = botOfferKey(offer);
    if (cards.has(key) || (isApp && !offer.bot.isOfficial)) continue;
    offers.set(key, offer);
  }
  return [...offers.values()];
};

/**
 * Shown where the cards would be when no OFFICIAL bot plays the setup. It is
 * deliberately general: it says nothing about which bot is missing, only that
 * none is here, so it stays true whatever the reason.
 */
const NO_OFFICIAL_BOT_MESSAGE =
  "No official bot is available right now. Try again later.";

/** Why there is no card: the server says they are all away, or none fits. */
export const noOfficialBotMessage = (
  officialBots: OfficialBotsStatus | undefined,
): string =>
  officialBots === "away" ? BOTS_DOWN_MESSAGE : NO_OFFICIAL_BOT_MESSAGE;
