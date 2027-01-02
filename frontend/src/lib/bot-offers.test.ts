import { describe, expect, it } from "bun:test";
import { createBotGameSchema } from "../../../shared/contracts/games";
import type { ListedBot } from "../../../shared/contracts/custom-bot-protocol";
import { BOTS_DOWN_MESSAGE } from "./bots-availability";
import {
  botOfferKey,
  HOME_BOT_GAME,
  noOfficialBotMessage,
  officialBotOffers,
  otherBotOffers,
  type BotGameSetup,
  type BotOffer,
} from "./bot-offers";

const bot = (botId: string, isOfficial: boolean): ListedBot => ({
  id: `client:${botId}`,
  clientId: "client",
  botId,
  name: botId,
  isOfficial,
  isAnalysisBot: false,
  placement: "opponent",
  appearance: {},
  variants: {},
});
const at = (listed: ListedBot, boardWidth: number, boardHeight: number) => ({
  bot: listed,
  boardWidth,
  boardHeight,
});

const easy = bot("easy", true);
const strong = bot("strong", true);
const custom = bot("custom", false);

describe("HOME_BOT_GAME", () => {
  it("is a setup that the server starts a game from", () => {
    expect(
      createBotGameSchema.safeParse({ botId: easy.id, config: HOME_BOT_GAME })
        .success,
    ).toBe(true);
  });
});

describe("officialBotOffers", () => {
  it("gives the official bots in the server's order, at the chosen size", () => {
    expect(
      officialBotOffers([strong, custom, easy], {
        ...HOME_BOT_GAME,
        boardWidth: 9,
        boardHeight: 7,
      }),
    ).toEqual([at(strong, 9, 7), at(easy, 9, 7)]);
  });
});

/** No bot game on offer may be out of reach: a card or a row for each. */
describe("otherBotOffers", () => {
  const offersOnSite = (
    matching: ListedBot[],
    recommended: BotOffer[],
    setup: BotGameSetup,
  ) => otherBotOffers(matching, recommended, setup, false);

  it("gives the app no bot of a stranger, and our bots at other sizes", () => {
    expect(
      otherBotOffers(
        [easy, custom],
        [at(custom, 6, 6), at(easy, 6, 6)],
        HOME_BOT_GAME,
        true,
      ),
    ).toEqual([at(easy, 6, 6)]);
  });

  it("has the custom bot that plays the chosen options", () => {
    expect(offersOnSite([easy, custom], [], HOME_BOT_GAME)).toEqual([
      at(custom, 8, 8),
    ]);
  });

  it("has the custom bot that plays only a size of its own, at that size", () => {
    expect(
      offersOnSite([easy], [at(easy, 8, 8), at(custom, 6, 5)], HOME_BOT_GAME),
    ).toEqual([at(custom, 6, 5)]);
  });

  it("lists a bot once per size, not once per server list", () => {
    expect(
      offersOnSite(
        [custom],
        [at(custom, 8, 8), at(custom, 7, 7)],
        HOME_BOT_GAME,
      ).map(botOfferKey),
    ).toEqual(["client:custom 8x8", "client:custom 7x7"]);
  });

  it("has an official bot at each recommended size that its card is not", () => {
    // Animal Cycle: one official bot, recommended at 7x7 and 9x9.
    const recommended = [at(easy, 7, 7), at(easy, 9, 9)];
    expect(offersOnSite([easy], recommended, HOME_BOT_GAME)).toEqual(
      recommended,
    );
    expect(
      offersOnSite([easy], recommended, {
        ...HOME_BOT_GAME,
        boardWidth: 7,
        boardHeight: 7,
      }),
    ).toEqual([at(easy, 9, 9)]);
  });

  it("has an official bot that does not play the chosen options", () => {
    expect(offersOnSite([easy], [at(strong, 9, 9)], HOME_BOT_GAME)).toEqual([
      at(strong, 9, 9),
    ]);
  });
});

describe("noOfficialBotMessage", () => {
  it("speaks of maintenance only when the server says the bots are away", () => {
    expect(noOfficialBotMessage("away")).toBe(BOTS_DOWN_MESSAGE);
    expect(noOfficialBotMessage("online")).toStartWith("No official bot");
    // The list did not load: nobody knows why.
    expect(noOfficialBotMessage(undefined)).toStartWith("No official bot");
  });
});
