import { describe, expect, test } from "bun:test";
import { isPlayersName, shownName } from "./shown-name";

const player = (displayName: string) => ({ displayName, isBot: false });
const bot = (displayName: string) => ({ displayName, isBot: true });

describe("the name that this device shows", () => {
  test("a blocked name is hidden in each form of its capitals", () => {
    const blocked = ["bad name"];
    expect(shownName(player("Bad NAME"), blocked, false)).toBe(
      "Blocked player",
    );
    expect(shownName(player("Bad Name 2"), blocked, false)).toBe("Bad Name 2");
  });

  test("the app shows no name that a stranger gave to a bot", () => {
    expect(shownName(bot("Rude words"), [], true)).toBe("Custom bot");
    expect(shownName(bot("Rude words"), [], false)).toBe("Rude words");
    expect(shownName(bot("Easy Bot"), [], true)).toBe("Easy Bot");
  });

  test("a name of ours has no flag", () => {
    for (const seat of [
      player("Guest Otter"),
      player("Deleted player"),
      player("Name removed"),
      bot("Easy Bot"),
    ])
      expect(isPlayersName(seat)).toBe(false);
    for (const name of ["Anna", "Player_abcdefghij"])
      expect(isPlayersName(player(name))).toBe(true);
  });
});
