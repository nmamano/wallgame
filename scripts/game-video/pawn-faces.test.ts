import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  boardFaces,
  calledScared,
  faceDrawing,
  mouseShocked,
  pawnKey,
  tellsResult,
} from "./pawn-faces.mjs";
import { replayDistances } from "./race-replay";
import type { GameResult } from "../../shared/domain/game-types";

/** The faces on each board of a short game on 4x4, by pawn. */
const facesOf = (moves: string[], result?: GameResult) => {
  const { states } = replayDistances({
    variant: "standard",
    boardWidth: 4,
    boardHeight: 4,
    initialState: {
      pawns: {
        p1: { cat: [0, 0], mouse: [3, 3] },
        p2: { cat: [3, 0], mouse: [0, 3] },
      },
      walls: [],
      turn: { playerId: 2, actionsTaken: [] },
    },
    moves,
  });
  return boardFaces(states, result).map((faces) => Object.fromEntries(faces));
};

describe("boardFaces", () => {
  test("the site's rule on each board: calm beside a cat behind a wall", () => {
    // Red's cat is 3 steps from blue's mouse along the top row, and then 7
    // round blue's two walls; blue's cat stays at 3.
    expect(facesOf([">a4.>a3"])).toEqual([
      { "p1-mouse": "scared", "p2-mouse": "scared" },
      { "p1-mouse": "scared" },
    ]);
  });

  test("the result counts on the last board only", () => {
    const won = facesOf([">a4.>a3"], { winner: 1, reason: "resignation" });
    expect(won[0]).toEqual({ "p1-mouse": "scared", "p2-mouse": "scared" });
    expect(won[1]).toEqual({ "p1-cat": "happy", "p1-mouse": "scared" });
  });
});

describe("mouseShocked", () => {
  const on = (face: "scared" | "caught" | "hunting", pawn = "p1-mouse") =>
    new Map([[pawn, face]]);
  test("a mouse with its scared or caught face, not a calm one or its cat", () => {
    expect(mouseShocked(on("scared"), 1)).toBe(true);
    expect(mouseShocked(on("caught"), 1)).toBe(true);
    expect(mouseShocked(on("scared"), 2)).toBe(false);
    expect(mouseShocked(on("hunting", "p1-cat"), 1)).toBe(false);
    expect(mouseShocked(new Map(), 1)).toBe(false);
  });
});

describe("tellsResult", () => {
  test("a resignation shows with its card, or as the ending hits", () => {
    expect(tellsResult({}, 0)).toBe(false);
    expect(tellsResult({ overlay: { card: "you-died" } }, 0)).toBe(true);
    expect(tellsResult({ overlay: { card: "resign-flag" } }, 0)).toBe(true);
    expect(tellsResult({ overlay: { card: "mission-passed" } }, 0)).toBe(true);
    expect(tellsResult({ overlay: { card: "eternity-later" } }, 0)).toBe(false);
    expect(tellsResult({ overlay: { card: undefined }, ending: null }, 0)).toBe(
      false,
    );
    expect(tellsResult({ ending: { t: 0 } }, 0)).toBe(true);
    // The replay ending rewinds first.
    expect(tellsResult({ ending: { t: 1.3 } }, 1.4)).toBe(false);
    expect(tellsResult({ ending: { t: 1.4 } }, 1.4)).toBe(true);
  });
});

describe("faceDrawing", () => {
  const file = (name: string) =>
    readFileSync(
      join(import.meta.dir, "../../frontend/public/pawns", `${name}.svg`),
      "utf8",
    ).trim();

  test("draws what the site's face file holds, and nothing for a calm pawn", () => {
    const cat = { type: "cat", coat: "ruthless", color: "red" };
    expect(faceDrawing(cat, "hunting")?.()).toBe(
      file("cat-ruthless-hunting-red"),
    );
    const mouse = { type: "mouse", color: "blue" };
    expect(faceDrawing(mouse, "scared")?.()).toBe(file("mouse-scared-blue"));
    expect(faceDrawing(mouse, undefined)).toBeNull();
  });
});

test("a pawn's key names its player and its piece", () => {
  expect(pawnKey({ player: 2, type: "mouse" })).toBe("p2-mouse");
});

describe("calledScared", () => {
  test("a scared event scares the mouse on its cell, on the board after its ply only", () => {
    const pawns = [
      { player: 1, type: "mouse", cell: "g4" },
      { player: 2, type: "mouse", cell: "b3" },
      { player: 2, type: "cat", cell: "g4" },
    ];
    const events = [
      { kind: "scared", ply: 9, cell: "g4" },
      { kind: "laugh", ply: 9, cell: "b3" },
    ];
    expect(calledScared(events, 10, pawns)).toEqual([1]);
    expect(calledScared(events, 9, pawns)).toEqual([]);
    expect(calledScared(events, 11, pawns)).toEqual([]);
  });
});
