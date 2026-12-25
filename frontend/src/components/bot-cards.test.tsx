/** @jsxImportSource react */
import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ListedBot } from "../../../shared/contracts/custom-bot-protocol";
import { botOfferKey, type BotOffer } from "@/lib/bot-offers";
import { colorFilterMap } from "@/lib/player-colors";
import { BotCards } from "./bot-cards";
import { OtherBotRows } from "./game-setup/other-bots";

// The cats' paths start with it (lib/asset-url.ts). Vite puts it into the
// build; Bun 1.5 has a default for it, but Bun 1.4, which CI runs, has none.
process.env.BASE_URL ??= "/";

const offer = (
  name: string,
  appearance: ListedBot["appearance"] = {},
  isOfficial = true,
): BotOffer => ({
  bot: {
    id: `client:${name}`,
    clientId: "client",
    botId: name,
    name,
    isOfficial,
    isAnalysisBot: false,
    placement: "opponent",
    appearance,
    variants: {},
  },
  boardWidth: 8,
  boardHeight: 8,
});
const easy = offer("Easy Bot", { color: "green", catStyle: "cat9.svg" });
const normal = offer("Normal Bot", { color: "pink", catStyle: "cat59.svg" });

const cards = (props: Partial<Parameters<typeof BotCards>[0]>) =>
  renderToStaticMarkup(
    <BotCards
      offers={[easy, normal]}
      unavailable="nobody here"
      startingKey={null}
      error={null}
      onPlay={() => undefined}
      {...props}
    />,
  );
const count = (html: string, part: string) => html.split(part).length - 1;

describe("BotCards", () => {
  it("shows each bot's own cat in its own colour", () => {
    const html = cards({});
    expect(html).toContain('aria-label="Play Easy Bot"');
    expect(html).toContain('aria-label="Play Normal Bot"');
    expect(html).toContain("cat/cat9.svg");
    expect(html).toContain("cat/cat59.svg");
    expect(html).toContain(colorFilterMap.green);
    expect(html).toContain(colorFilterMap.pink);
  });

  it("says Start here once, on the first of several bots", () => {
    const html = cards({});
    expect(count(html, "Start here")).toBe(1);
    expect(html.indexOf("Start here")).toBeLessThan(html.indexOf("Normal Bot"));
    expect(cards({ offers: [normal] })).not.toContain("Start here");
  });

  it("offers nothing to tap while the bots load", () => {
    const html = cards({ offers: null });
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("<button");
    expect(html).not.toContain("nobody here");
  });

  it("takes no second tap while a game starts", () => {
    const html = cards({ startingKey: botOfferKey(easy) });
    expect(count(html, "<button")).toBe(2);
    expect(count(html, 'aria-disabled="true"')).toBe(2);
    expect(count(html, 'aria-busy="true"')).toBe(1);
  });

  it("keeps the cards after a failed start, with the error", () => {
    const html = cards({ error: "Bot not found" });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Bot not found");
    expect(html).not.toContain('aria-disabled="true"');
  });

  it("says why when there is no official bot", () => {
    const html = cards({ offers: [] });
    expect(html).toContain("nobody here");
    expect(html).not.toContain("<button");
  });
});

describe("OtherBotRows", () => {
  const custom = offer("Somebody's Bot", {}, false);
  const rows = (offers: BotOffer[], startingKey: string | null = null) =>
    renderToStaticMarkup(
      <OtherBotRows
        offers={offers}
        startingKey={startingKey}
        onPlay={() => undefined}
      />,
    );

  it("names the bot, its kind and its board size", () => {
    const html = rows([{ ...custom, boardWidth: 7, boardHeight: 6 }]);
    expect(html).toContain("Somebody&#x27;s Bot 6×7");
    expect(html).toContain("custom");
  });

  it("is not there without such a bot", () => {
    expect(rows([])).toBe("");
  });

  it("takes no tap while a card's game starts", () => {
    expect(rows([custom], botOfferKey(easy))).toContain('aria-disabled="true"');
  });
});
