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
    // A name that is stored does not change in a second check.
    expect(checkPlayerName(name)).toEqual({ name });
  });

  test.each([
    ["only hidden signs", "\u200B\u3164\u2800\uFE0F"],
    ["our own word with a hidden sign", "gu\u200Best"],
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

describe("a hidden sign goes away, so no two names look the same", () => {
  test.each([
    ["a zero-width space", "An\u200Bna", "Anna"],
    ["a sign that turns the text", "Anna\u202Egnp", "Annagnp"],
    ["a soft hyphen", "An\u00ADna", "Anna"],
    ["a Hangul filler", "Anna\u3164", "Anna"],
    ["an empty Braille cell", "Anna\u2800", "Anna"],
    ["a control sign", "Anna\u0007", "Anna"],
    ["a new line", "Anna\nB", "Anna B"],
    ["one between two spaces", "Anna \u200B B", "Anna B"],
    ["one between a letter and its accent", "Jose\u200B\u0301", "Jos\u00E9"],
    ["a phone's heart", "I \u2764\uFE0F chess", "I \u2764 chess"],
    [
      "a phone's shrug",
      "Anna \u{1F937}\u200D\u2640\uFE0F",
      "Anna \u{1F937}\u2640",
    ],
  ])("%s", (_, typed, name) => {
    expect(checkPlayerName(typed)).toEqual({ name });
    // A name that is stored does not change in a second check.
    expect(checkPlayerName(name)).toEqual({ name });
  });
});

describe("the word filter", () => {
  test.each([
    "fuck",
    "f_u_c_k",
    "f u c k",
    "nazi",
    "Nazis",
    "nazi88",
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
    "Nazım",
    "Nazira",
    "Nazish",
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
