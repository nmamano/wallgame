import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  SCARED_STEPS,
  calledScared,
  scaredMice,
  scaredMouse,
} from "./pawn-faces.mjs";
import { replayDistances } from "./race-replay";

const PAWNS = join(import.meta.dir, "../../frontend/public/pawns");
const mice = readdirSync(PAWNS).filter((f) => f.startsWith("mouse-"));

describe("scaredMouse", () => {
  test("every mouse of the site gets the scared face on its own body", () => {
    expect(mice.length).toBeGreaterThan(0);
    for (const file of mice) {
      const svg = readFileSync(join(PAWNS, file), "utf8");
      const scared = scaredMouse(svg);
      // The body, in its own colour, is the same; the calm eye is gone.
      const body = /<path d="M13\.6 83 [^>]*>/g;
      expect(scared.match(body)).toEqual(svg.match(body));
      const calmEye = 'rx="11" ry="11.66" fill="#ffffff"';
      expect(svg).toContain(calmEye);
      expect(scared).not.toContain(calmEye);
      // The eyebrows keep the mouse's own dark shade.
      const brow = /stroke="(#\w+)" stroke-width="2\.6"/.exec(svg)?.[1];
      expect(scared).toContain(`stroke="${brow}" stroke-width="4.2"`);
      // Well formed: every group and clip that opens closes.
      for (const tag of ["g", "clipPath", "svg"]) {
        const opens = scared.match(new RegExp(`<${tag}[ >]`, "g"))?.length;
        expect(scared.split(`</${tag}>`).length - 1).toBe(opens ?? 0);
      }
    }
  });

  test("a mouse with another drawing, and a cat, are refused", () => {
    const svg = readFileSync(join(PAWNS, "mouse-red.svg"), "utf8");
    const others = [
      svg.replaceAll('cx="36.4"', 'cx="35"'),
      svg.replaceAll('cx="23.2"', 'cx="22"'),
      svg.replace('stroke-width="2.6"', 'stroke-width="2.7"'),
      readFileSync(join(PAWNS, "cat-red.svg"), "utf8"),
    ];
    for (const other of others) {
      expect(() => scaredMouse(other)).toThrow("draw its scared face again");
    }
  });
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

describe("scaredMice", () => {
  const track = (
    hunter: string,
    target: string,
    player: number,
    walks: number[],
  ) => ({ hunter: { type: hunter }, target: { type: target, player }, walks });

  test("a mouse is scared from 3 steps to the catch, each on its own", () => {
    expect(SCARED_STEPS).toBe(3);
    const tracks = [
      track("cat", "mouse", 2, [4, 3, 1, 0]),
      track("cat", "mouse", 1, [9, 9, 3, 4]),
    ];
    expect([0, 1, 2, 3].map((i) => [...scaredMice(tracks, i)])).toEqual([
      [],
      [2],
      [2, 1],
      [2],
    ]);
  });

  test("only a mouse that a cat hunts", () => {
    const tracks = [
      track("mouse", "elephant", 1, [1]),
      track("cat", "home", 1, [1]),
      track("dog", "cat", 2, [1]),
    ];
    expect([...scaredMice(tracks, 0)]).toEqual([]);
  });

  test("the steps go round the walls: calm beside a cat behind one", () => {
    // Red's cat is 3 steps from blue's mouse along the top row, and then 7
    // round blue's two walls; blue's cat stays at 3.
    const { tracks } = replayDistances({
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
      moves: [">a4.>a3"],
    });
    expect([...scaredMice(tracks, 0)].sort()).toEqual([1, 2]);
    expect([...scaredMice(tracks, 1)]).toEqual([1]);
  });
});
