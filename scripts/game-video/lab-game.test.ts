import { describe, expect, test } from "bun:test";
import {
  gameLinkIn,
  isLabGame,
  labBodyProblem,
  labFileOf,
  withBotCoats,
} from "./lab-game.mjs";

describe("lab games (Wall Game PM, 2026-12-06)", () => {
  test("a lab id starts lab-; a site id never does", () => {
    expect(isLabGame("lab-2026-12-06-01")).toBe(true);
    expect(isLabGame("3itYGlon")).toBe(false);
    expect(isLabGame(undefined)).toBe(false);
  });
  test("its file is <root>/<UTC day>/<id>.json", () => {
    expect(labFileOf("/r", "lab-2026-12-06-07")).toBe(
      "/r/2026-12-06/lab-2026-12-06-07.json",
    );
    expect(labFileOf("/r", "lab-x")).toBeNull();
    expect(labFileOf("/r", "lab-2026-12-06-07/../x")).toBeNull();
  });
  test("its body is a finished game's replay with source lab and its own id", () => {
    const id = "lab-2026-12-06-01";
    const body = { kind: "replay", gameId: id, source: "lab" };
    expect(labBodyProblem(body, id)).toBeNull();
    expect(labBodyProblem({ ...body, source: "site" }, id)).toMatch(/source/);
    expect(
      labBodyProblem({ ...body, gameId: "lab-2026-12-06-02" }, id),
    ).toMatch(/gameId/);
    expect(labBodyProblem({ ...body, kind: "live" }, id)).toMatch(/kind/);
    expect(labBodyProblem(null, id)).toMatch(/not a JSON object/);
  });
  test("a bot's sticker in the file becomes its coat; a person's does not", () => {
    const seat = (configType: string, appearance?: object) => ({
      displayName: "x",
      configType,
      ...(appearance && { appearance }),
    });
    interface Body {
      matchStatus: { players: { appearance?: { botCoat?: string } }[] };
    }
    const coats = (...players: object[]) => {
      const body = withBotCoats({ matchStatus: { players } }) as Body;
      return body.matchStatus.players.map((p) => p.appearance?.botCoat);
    };
    expect(
      coats(
        seat("bot", { pawnColor: "pink", catSkin: "cat59.svg" }),
        seat("bot", { pawnColor: "purple", catSkin: "cat82.svg" }),
      ),
    ).toEqual(["normal", "superhuman"]);
    // A file from a newer lab holds the coat itself.
    expect(
      coats(
        seat("bot", { botCoat: "easy", catSkin: "default" }),
        seat("bot"),
        seat("bot", { catSkin: "cat3.svg" }),
        seat("you", { catSkin: "cat82.svg" }),
      ),
    ).toEqual(["easy", undefined, undefined, undefined]);
  });
  test("a game link is /game/<id> or /go/<n>; the play page /go is not", () => {
    expect(gameLinkIn("wallgame.io/game/abc")).toBe(true);
    expect(gameLinkIn("solve it: wallgame.io/go/3")).toBe(true);
    expect(gameLinkIn("stay humble: wallgame.io/go")).toBe(false);
    expect(gameLinkIn("play free at wallgame.io")).toBe(false);
  });
});
