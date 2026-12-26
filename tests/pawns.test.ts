import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { configFileSchema } from "../official-custom-bot-client/src/config-schema";
import { PAWNS_DIR, pawnFiles } from "../scripts/pawns/write-pawn-files";
import { storedAppearance } from "../server/db/replay-assembly";
import { normalizeAppearance } from "../server/games/stored-rows";
import { botAppearanceSchema } from "../shared/contracts/custom-bot-config-schema";
import { appearanceSchema } from "../shared/contracts/games";
import { mapBotAppearance } from "../shared/domain/bot-appearance";
import { BOT_COATS, botCoatOf } from "../shared/domain/pawn-styles";

const ROOT = path.resolve(import.meta.dir, "..");

describe("pawn files", () => {
  test("the site ships exactly what scripts/pawns draws (bun run pawns:files)", () => {
    const drawn = pawnFiles();
    expect(readdirSync(PAWNS_DIR).sort()).toEqual([...drawn.keys()].sort());
    const stale = [...drawn].filter(
      ([name, text]) =>
        readFileSync(path.join(PAWNS_DIR, name), "utf8") !== text,
    );
    expect(stale.map(([name]) => name)).toEqual([]);
  });
});

describe("a bot's coat", () => {
  test("is a coat's name, or the sticker that the official bot had", () => {
    for (const coat of BOT_COATS) expect(botCoatOf(coat)).toBe(coat);
    expect(botCoatOf(" cat9.svg ")).toBe("easy");
    expect(botCoatOf("cat82.svg")).toBe("superhuman");
  });

  test("any other text is the plain cat (board task 6a245eee)", () => {
    for (const style of [
      undefined,
      null,
      "",
      "default",
      "cat3.svg",
      "/api/logout",
      "https://attacker.example/p.svg",
      "../easy",
      "constructor",
      "__proto__",
    ]) {
      expect(botCoatOf(style)).toBeUndefined();
    }
  });

  test("a config that still names stickers connects, and its styles go", () => {
    const parsed = botAppearanceSchema.parse({
      color: "green",
      dogStyle: "dog-one-line-02.svg",
      catStyle: "cat9.svg",
      mouseStyle: "mouse77.svg",
    });
    expect(mapBotAppearance(parsed)).toEqual({
      pawnColor: "green",
      botCoat: "easy",
    });
    expect(
      botAppearanceSchema.safeParse({ catStyle: "c".repeat(65) }).success,
    ).toBe(false);
  });

  test("a person cannot send one", () => {
    expect(
      appearanceSchema.parse({
        pawnColor: "red",
        botCoat: "superhuman",
        catSkin: "cat82.svg",
      }),
    ).toEqual({ pawnColor: "red" });
  });

  test("goes into the game's row and back, for a bot only", () => {
    const row = normalizeAppearance({ pawnColor: "pink", botCoat: "normal" });
    expect(row).toMatchObject({ pawnColor: "pink", catSkin: "normal" });
    expect(storedAppearance({ ...row, playerConfigType: "bot" })).toEqual({
      pawnColor: "pink",
      botCoat: "normal",
    });
    // A game before 2027: a person and a bot could have the same sticker.
    const old = { pawnColor: null, catSkin: "cat59.svg" };
    expect(storedAppearance({ ...old, playerConfigType: "bot" })).toEqual({
      pawnColor: "default",
      botCoat: "normal",
    });
    expect(storedAppearance({ ...old, playerConfigType: "you" })).toEqual({
      pawnColor: "default",
    });
  });

  // The file keeps the old sticker names until no rollback can bring back a
  // server from before the coats: that one refuses the whole attach for a name
  // it does not know, and all five bots would be offline.
  test("the official bots wear the five coats, one each", () => {
    const file = "official-custom-bot-client/transformer.prod.config.json";
    const config = configFileSchema.parse(
      JSON.parse(readFileSync(path.join(ROOT, file), "utf8")),
    );
    expect(
      config.bots.map((bot) => mapBotAppearance(bot.appearance).botCoat).sort(),
    ).toEqual([...BOT_COATS].sort());
  });
});
