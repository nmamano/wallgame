/** What a player may choose as a name (shared/domain/player-name.ts). */
import { describe, expect, test } from "bun:test";
import { hasBadWord } from "../server/name-words";
import {
  BLOCKED_NAME,
  checkPlayerName,
  NAME_MAX,
  REMOVED_NAME,
} from "../shared/domain/player-name";

describe("the form of a name", () => {
  test.each([
    ["Anna", "Anna"],
    ["  Anna   B ", "Anna B"],
    ["Player_abcdefghij", "Player_abcdefghij"],
    ["José", "José"],
    ["Jose\u0301", "José"],
    ["Ａｎｎａ", "Anna"],
    ["日本語の名前", "日本語の名前"],
    ["🐱🐱🐱", "🐱🐱🐱"],
    ["🐱".repeat(NAME_MAX), "🐱".repeat(NAME_MAX)],
  ])("%p is good", (typed, name) => {
    expect(checkPlayerName(typed)).toEqual({ name });
  });

  test.each([
    ["a zero-width space", "An\u200Bna"],
    ["a sign that turns the text", "Anna\u202Egnp"],
    ["a soft hyphen", "An\u00ADna"],
    ["a variation selector", "Anna\uFE0F"],
    ["a Hangul filler", "Anna\u3164"],
    ["an empty Braille cell", "Anna\u2800"],
    ["a control sign", "Anna\u0007"],
    ["only spaces", "      "],
    ["two letters", " ab "],
    ["25 letters", "a".repeat(NAME_MAX + 1)],
    ["our own word", "Cool Bot"],
    ["our own word in wide letters", "ｇｕｅｓｔ 7"],
    ["the name of a replaced name", REMOVED_NAME.toUpperCase()],
    ["the name of a blocked player", `x ${BLOCKED_NAME}`],
  ])("%s is refused", (_, typed) => {
    expect(checkPlayerName(typed).error).toBeString();
  });
});

describe("the word filter", () => {
  test.each([
    "fuck",
    "f_u_c_k",
    "f u c k",
    "nazi",
    "xX_nazi_Xx",
    "Ad0lf H1tler",
    "killyourself",
    "Kill Yourself",
    "hijo de puta",
    "Maricón",
  ])("%p is refused", (name) => {
    expect(hasBadWord(name)).toBe(true);
  });

  test.each([
    "Ignazio",
    "Computador",
    "Reputation",
    "Bass Hit",
    "Dickens",
    "Scunthorpe",
    "Kill_Bill",
    "J R R Tolkien",
    "Player_abcdefghij",
  ])("%p is good", (name) => {
    expect(hasBadWord(name)).toBe(false);
  });
});
