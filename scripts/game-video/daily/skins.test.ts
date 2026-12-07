import { describe, expect, test } from "bun:test";
import { missingSkinFiles, skinRepeatNotes } from "./skins.mjs";

const list = (red: object, blue: object) => ({ skins: { red, blue } });

describe("skin pairs vary from video to video (C96)", () => {
  test("a seat pair of the last video warns", () => {
    const last = {
      id: "v-1",
      edl: list(
        { cat: "cat1.svg", mouse: "mouse2.svg" },
        { cat: "cat3.svg", mouse: "mouse4.svg" },
      ),
    };
    expect(
      skinRepeatNotes(
        list(
          { cat: "cat3.svg", mouse: "mouse4.svg" },
          { cat: "cat5.svg", mouse: "mouse6.svg" },
        ),
        last,
      ),
    ).toEqual([
      "WARNING: the skins cat3.svg and mouse4.svg are a seat's pair in the last video (v-1): vary the pairs from video to video (C96)",
    ]);
  });
  test("new pairs, no list skins or no last video: no warning", () => {
    const last = {
      id: "v-1",
      edl: list({ cat: "cat1.svg", mouse: "mouse2.svg" }, {}),
    };
    expect(
      skinRepeatNotes(list({ cat: "cat1.svg", mouse: "mouse9.svg" }, {}), last),
    ).toEqual([]);
    expect(skinRepeatNotes({}, last)).toEqual([]);
    expect(skinRepeatNotes(list({ cat: "cat1.svg" }, {}), null)).toEqual([]);
  });
});

describe("a list's skins name files the site ships", () => {
  test("a known file passes, an unknown one is named", () => {
    expect(
      missingSkinFiles(
        list(
          { cat: "cat82.svg", mouse: "mouse52.svg" },
          { cat: "cat9999.svg" },
        ),
      ),
    ).toEqual(["skins.blue.cat cat9999.svg"]);
    expect(missingSkinFiles({})).toEqual([]);
  });
});
