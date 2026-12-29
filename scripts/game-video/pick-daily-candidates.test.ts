import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gameEligibility } from "./daily-candidates";
import { labGame, type LabGameFile } from "./pick-daily-candidates";
import type { SemanticGame } from "./semantics/facts";
import { testTmp } from "./test-tmp";

const TEST_TMP = testTmp();

/** EDP5pYum's moves as a lab game of two official bots (Normal Bot wins). */
const labFile = (over: Partial<LabGameFile> = {}): LabGameFile => {
  const { game } = JSON.parse(
    readFileSync(
      new URL("semantics/fixtures/EDP5pYum.json", import.meta.url),
      "utf8",
    ),
  ) as { game: SemanticGame };
  const players = (names: [string, string]) =>
    names.map((displayName, i) => ({
      role: i === 0 ? "host" : "joiner",
      playerId: i + 1,
      displayName,
      connected: false,
      ready: true,
      configType: "bot",
    }));
  return {
    kind: "replay",
    gameId: "lab-2026-12-06-1",
    source: "lab",
    matchStatus: {
      createdAt: Date.parse("2026-12-06T10:00:00Z"),
      players: players(["Superhuman Bot", "Normal Bot"]),
    },
    state: {
      status: "finished",
      result: { winner: 2, reason: "capture" },
      initialState: game.initialState,
      history: game.moves.map((notation, index) => ({
        index,
        notation,
        timeLeftSeconds: null,
      })),
      config: {
        variant: game.variant,
        boardWidth: game.boardWidth,
        boardHeight: game.boardHeight,
      },
    },
    ...over,
  } as unknown as LabGameFile;
};

describe("--lab: lab games of our bots as candidates (Wall Game PM, 2026-12-06)", () => {
  test("a lab file reads as a stored game of two official bots, never rated, source lab", () => {
    const g = labGame(labFile());
    expect(g).toMatchObject({
      gameId: "lab-2026-12-06-1",
      source: "lab",
      rated: false,
      puzzleId: null,
      puzzleGameId: null,
      startedAt: "2026-12-06T10:00:00.000Z",
    });
    expect(g.seats.map((s) => [s.displayName, s.outcomeRank])).toEqual([
      ["Superhuman Bot", 2],
      ["Normal Bot", 1],
    ]);
    const v = gameEligibility(g);
    expect(v).toMatchObject({
      eligible: true,
      seatKinds: ["official bot", "official bot"],
      result: { winner: 2, reason: "capture" },
    });
  });

  test("refused: a site id, an unfinished game, and a bot the strength table does not rate", () => {
    expect(() => labGame(labFile({ gameId: "EDP5pYum" }))).toThrow(
      'a lab game id starts with "lab-"',
    );
    const f = labFile();
    expect(() =>
      labGame({ ...f, state: { ...f.state, status: "playing" } }),
    ).toThrow("not finished");
    const easy = labFile();
    easy.matchStatus.players[0].displayName = "Easy Bot";
    expect(() => labGame(easy)).toThrow("is not a rated official bot");
  });

  test("the report builder takes a lab folder: same entry, source lab, no game page", () => {
    const dir = TEST_TMP.dir("lab-");
    // One name on both seats, as in most lab games.
    const twins = labFile();
    twins.matchStatus.players[0].displayName = "Normal Bot";
    writeFileSync(join(dir, "lab-2026-12-06-1.json"), JSON.stringify(twins));
    const out = join(TEST_TMP.dir("out-"), "lab-2026-12-06.json");
    const run = Bun.spawnSync({
      cmd: [
        process.execPath,
        resolve(import.meta.dir, "pick-daily-candidates.ts"),
        "--lab",
        dir,
        "--out",
        out,
      ],
      env: { ...process.env, TMPDIR: TEST_TMP.root },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain(
      "lab-2026-12-06-1  LAB game (4090, not on wallgame.io)",
    );
    expect(run.stdout.toString()).not.toContain("wallgame.io/game/lab-");
    const report = JSON.parse(readFileSync(out, "utf8")) as {
      source: unknown;
      ranked: {
        gameId: string;
        source: string;
        moves: string[];
        picks: { mover: number; description: string }[];
        beats: { description: string }[];
        escapes: { description: string }[];
      }[];
    };
    expect(report.source).toEqual({ kind: "lab", dir });
    expect(report.ranked).toHaveLength(1);
    expect(report.ranked[0]).toMatchObject({
      gameId: "lab-2026-12-06-1",
      source: "lab",
    });
    // The sentences tell the sides apart: player 1 of two bots is red.
    const [{ picks, beats, escapes }] = report.ranked;
    expect(picks.length).toBeGreaterThan(0);
    for (const { mover, description } of picks) {
      expect(description).toStartWith(mover === 1 ? "Red's " : "Blue's ");
    }
    for (const { description } of [...picks, ...beats, ...escapes]) {
      expect(description).not.toContain("Bot");
    }
    expect(report.ranked[0].moves).toEqual(
      labFile().state.history.map((h) => h.notation),
    );
  });
});
