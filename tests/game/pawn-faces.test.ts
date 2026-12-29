import { describe, expect, test } from "bun:test";
import { Grid } from "../../shared/domain/grid";
import type {
  Cell,
  GamePawns,
  GameResult,
  PlayerId,
  WallPosition,
} from "../../shared/domain/game-types";
import { facedPawns } from "../../shared/domain/pawn-faces";

/** The faces, named "player + piece": only the ones that are not calm. */
const facesOn = (
  pawns: GamePawns,
  { result, walls = [] }: { result?: GameResult; walls?: WallPosition[] } = {},
) => {
  const grid = new Grid(8, 8, pawns.kind);
  walls.forEach((wall) => grid.addWall(wall));
  const config = { variant: pawns.kind } as Parameters<
    typeof facedPawns
  >[0]["config"];
  return Object.fromEntries(
    facedPawns({ grid, pawns, config }, result)
      .filter((pawn) => pawn.face)
      .map((pawn) => [`${pawn.playerId} ${pawn.type}`, pawn.face]),
  );
};

/** Player 2's cat and player 1's mouse stand far away, unless given. */
const standard = (
  cat1: Cell,
  mouse2: Cell,
  { mouse1 = [7, 0], cat2 = [0, 7] }: { mouse1?: Cell; cat2?: Cell } = {},
): GamePawns => ({
  kind: "standard",
  pawns: { 1: { cat: cat1, mouse: mouse1 }, 2: { cat: cat2, mouse: mouse2 } },
});
const wins = (
  winner: PlayerId,
  reason: GameResult["reason"] = "capture",
): GameResult => ({ winner, reason });

describe("the faces of a position", () => {
  test("a cat is four, three, two, one and zero steps from the mouse", () => {
    const near = (steps: number) => facesOn(standard([3, 0], [3, steps]));
    expect(near(4)).toEqual({});
    expect(near(3)).toEqual({ "2 mouse": "scared" });
    expect(near(2)).toEqual({ "1 cat": "hunting", "2 mouse": "scared" });
    expect(near(1)).toEqual({ "1 cat": "hunting", "2 mouse": "scared" });
    expect(near(0)).toEqual({ "1 cat": "happy", "2 mouse": "caught" });
  });

  test("the walls count: beside the cat but a long way round is calm", () => {
    const walls = [2, 3, 4].map((row) => ({
      cell: [row, 0] as Cell,
      orientation: "vertical" as const,
    }));
    expect(facesOn(standard([3, 0], [3, 1]), { walls })).toEqual({});
  });

  test("a mouse with no way to it is calm, not scared", () => {
    const walls: WallPosition[] = [
      { cell: [0, 0], orientation: "vertical" },
      { cell: [1, 0], orientation: "horizontal" },
    ];
    expect(facesOn(standard([0, 1], [0, 0]), { walls })).toEqual({});
  });

  test("a player's own cat scares nobody", () => {
    expect(facesOn(standard([3, 0], [0, 4], { mouse1: [3, 1] }))).toEqual({});
  });

  test("both cats can hunt at the same time", () => {
    const pawns = standard([3, 0], [3, 1], { mouse1: [6, 6], cat2: [6, 7] });
    expect(facesOn(pawns)).toEqual({
      "1 cat": "hunting",
      "2 mouse": "scared",
      "2 cat": "hunting",
      "1 mouse": "scared",
    });
  });
});

describe("the faces at the end of a game", () => {
  test("a mouse that walks into the cat is caught, whoever moved", () => {
    expect(facesOn(standard([3, 0], [3, 0]), { result: wins(1) })).toEqual({
      "1 cat": "happy",
      "2 mouse": "caught",
    });
  });

  test("one move with both catches: only its player has won", () => {
    const both = standard([3, 0], [3, 0], { mouse1: [6, 6], cat2: [6, 6] });
    expect(facesOn(both, { result: wins(1) })).toEqual({
      "1 cat": "happy",
      "2 mouse": "caught",
      "2 cat": "hunting",
      "1 mouse": "scared",
    });
  });

  test("a resignation: the winner's cat laughs, and nobody is caught", () => {
    const far = standard([0, 0], [7, 7]);
    expect(facesOn(far, { result: wins(2, "resignation") })).toEqual({
      "2 cat": "happy",
    });
    const near = standard([3, 0], [3, 1]);
    expect(facesOn(near, { result: wins(1, "timeout") })).toEqual({
      "1 cat": "happy",
      "2 mouse": "scared",
    });
    // The loser's cat keeps the face of the position.
    expect(facesOn(near, { result: wins(2, "resignation") })).toEqual({
      "1 cat": "hunting",
      "2 mouse": "scared",
      "2 cat": "happy",
    });
  });

  test("a draw changes no face", () => {
    const result: GameResult = { reason: "draw-agreement" };
    expect(facesOn(standard([0, 0], [7, 7]), { result })).toEqual({});
    expect(facesOn(standard([3, 0], [3, 3]), { result })).toEqual({
      "2 mouse": "scared",
    });
  });
});

describe("the other variants", () => {
  test("Classic: the cat laughs at home, and is calm one step before", () => {
    const classic = (cat1: Cell): GamePawns => ({
      kind: "classic",
      pawns: {
        1: { cat: cat1, home: [7, 7] },
        2: { cat: [0, 7], home: [7, 0] },
      },
    });
    expect(facesOn(classic([7, 6]))).toEqual({});
    expect(facesOn(classic([7, 7]))).toEqual({ "1 cat": "happy" });
  });

  const cycle = (
    cells: Partial<Record<"cat" | "elephant" | "mouse" | "dog", Cell>>,
  ): GamePawns => ({
    kind: "animal-cycle",
    pawns: {
      1: { cat: cells.cat ?? [0, 0], elephant: cells.elephant ?? [0, 7] },
      2: { mouse: cells.mouse ?? [7, 7], dog: cells.dog ?? [7, 0] },
    },
  });

  test("Animal Cycle: only the cat scares the mouse", () => {
    expect(facesOn(cycle({ mouse: [0, 2] }))).toEqual({
      "1 cat": "hunting",
      "2 mouse": "scared",
    });
    // The mouse hunts the elephant, and the dog hunts the cat.
    expect(facesOn(cycle({ mouse: [0, 6] }))).toEqual({});
    expect(facesOn(cycle({ dog: [0, 1] }))).toEqual({});
  });

  test("Animal Cycle: the winner's cat laughs, also when the elephant won", () => {
    const elephantWon = cycle({ elephant: [7, 0] });
    expect(facesOn(elephantWon, { result: wins(1) })).toEqual({
      "1 cat": "happy",
    });
    const mouseWon = cycle({ mouse: [0, 7] });
    expect(facesOn(mouseWon, { result: wins(2) })).toEqual({});
  });

  test("Survival: a mouse that got away is as the position says", () => {
    const pawns: GamePawns = {
      kind: "survival",
      cat: [3, 0],
      mouse: [3, 3],
    };
    expect(facesOn(pawns, { result: wins(2, "survival") })).toEqual({
      "2 mouse": "scared",
    });
  });
});
