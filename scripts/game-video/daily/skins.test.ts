import { expect, test } from "bun:test";
import { skinRepeatNotes } from "./skins.mjs";

const list = (red: object, blue: object) => ({ skins: { red, blue } });

test("a cat that the last video's list picked too warns; the plain cat does not (C96)", () => {
  const last = {
    id: "v-1",
    edl: list({ cat: "easy" }, { cat: "default" }),
  };
  expect(
    skinRepeatNotes(list({ cat: "default" }, { cat: "easy" }), last),
  ).toEqual([
    "WARNING: the easy cat is a seat's pick in the last video too (v-1): vary the cats from video to video (C96)",
  ]);
  expect(
    skinRepeatNotes(list({ cat: "puzzle" }, { cat: "default" }), last),
  ).toEqual([]);
  expect(skinRepeatNotes({}, last)).toEqual([]);
  expect(skinRepeatNotes(list({ cat: "easy" }, {}), null)).toEqual([]);
});
