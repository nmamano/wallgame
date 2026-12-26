/**
 * The meaning of every move of past games: label, strength, links and one
 * sentence per move (facts.ts, labels.ts, sentences.ts).
 *
 *   bun scripts/game-video/semantics/game-semantics.ts \
 *     (--item ITEM.json | --candidates DAY.json [--game ID ...]) \
 *     --out DIR [--engine] [--deep] [--vision] [--sentences]
 *     [--recent-items ITEMS_DIR]
 *
 * THE GAMES COME FROM FILES THE DAILY JOB ALREADY WROTE: a daily item
 * (items/<id>.json, its `candidate`) or a candidates day file (its `ranked`
 * list). Both hold the moves and the start position, so this script reads no
 * database and loads no production page. It never writes those files.
 *
 * --engine scores each game with the evaluation bar's engine on the 4090
 * (engine-eval.ts: one extra engine over ssh at nice 10, the Warden's limits
 * of 2026-10-29: desktop-status before the run, one engine at a time, a few
 * minutes at most per run). It needs WALLGAME_GPU_HOST. The scores go to
 * DIR/<game>.engine.json; a later run without --engine reads them from there.
 * Without either, the engine labels (threat, blunder, turn, punish,
 * trap-closes) do not appear.
 *
 * --deep checks each missed win (labels.ts MissedWin: the mover at 90% or
 * more threw it to 50% or less, C78) with PuzzleBot's engine at a deeper
 * search on the 4090 (deep-check.ts, about 30 s a ply; same limits as
 * --engine). It needs the engine scores (--engine now or an earlier run).
 * The checks go to DIR/<game>.deep.json; a later run reads them from there
 * and checks only new plies. The verdict is `confirmed` in each missed win.
 *
 * --forced searches every ply for a forced win of the side to move in 2 or 3
 * turns (forced-win.ts: an exact search on the game rules, CPU only, about
 * 1-300 s a ply). Each ply goes to DIR/<game>.forced/<ply>.json; a later run
 * reads them and searches only the missing plies. With engine scores it
 * skips a ply where the mover stays above 50% after the move (no puzzle by
 * C87, sentences.ts puzzlePlies). So a win the mover FOUND (the played
 * move wins: the chance stays high) is not searched either: under C87 it is
 * no puzzle (no risk was taken); use --forced-ply N for one such ply.
 * --forced-ply N searches that one ply of
 * each game, always, and writes nothing else, so a caller can run plies in
 * parallel (the 4090 desktop's CPU, by desktop-run). --forced-list prints
 * the plies that --forced would search ("<game> <ply>" lines) and stops:
 * the input of such a parallel run.
 *
 * --vision shoots each position's storyboard tile (DIR/<game>.tiles/) and
 * asks a model whether each labelled move can be SEEN in its tiles
 * (vision.ts); the result is `seen` in the json and a column in the .md.
 *
 * --sentences asks a model for one sentence per move (sentences.ts) and
 * checks each against the move's facts.
 *
 * --recent-items ITEMS_DIR (the app's daily/items) gives the pick marks the
 * endings of the video items of the last REPEAT_DAYS days (recentEndings, C84): a game
 * whose ending looks the same (sentences.ts sameEnding) gets "REPEAT of ...".
 *
 * Writes DIR/<game>.semantics.json (everything) and DIR/<game>.md (the short
 * table for a person).
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { GameResult, Variant } from "../../../shared/domain/game-types";
import { evalBarEngineFor } from "../daily-candidates";
import {
  EngineLink,
  engineConfig,
  gpuHostFromEnv,
  scoreGame,
} from "../engine-eval";
import { deepCheck, deepCommand } from "./deep-check";
import {
  gameFacts,
  type DeepData,
  type EngineData,
  type SemanticGame,
} from "./facts";
import { labelGame, missedWinPlies } from "./labels";
import {
  FORCED_CAP_MS,
  FORCED_VERSION,
  forcedWinAt,
  type ForcedWin,
} from "./forced-win";
import { replayDistances } from "../race-replay";
import {
  forcedWinLine,
  missedWinLine,
  paceLine,
  pickMarkLine,
  pickMarks,
  marksOut,
  gameEnding,
  REPEAT_DAYS,
  type RecentEnding,
  puzzlePlies,
  seatColorsOf,
  renderTable,
  writeSentences,
  type GameSemantics,
} from "./sentences";
import { checkSeen, shootTiles } from "./vision";

interface Args {
  item?: string;
  candidates?: string;
  games: string[];
  out: string;
  engine: boolean;
  deep: boolean;
  forced: boolean;
  forcedPly?: number;
  forcedList: boolean;
  sentences: boolean;
  vision: boolean;
  /** The app's daily/items folder: the pick marks name REPEAT endings. */
  recentItems?: string;
}

const parseArgs = (argv: string[]): Args => {
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    if (i === -1) return undefined;
    const v = argv[i + 1];
    // "--out --sentences" (an empty shell variable) must not name a folder.
    if (v === undefined || v.startsWith("--"))
      throw new Error(`--${name} needs a value`);
    return v;
  };
  const out = value("out");
  if (!out) throw new Error("--out DIR is required");
  const args: Args = {
    item: value("item"),
    candidates: value("candidates"),
    games: argv.flatMap((a, i) =>
      a === "--game" && argv[i + 1] ? [argv[i + 1]] : [],
    ),
    out,
    engine: argv.includes("--engine"),
    deep: argv.includes("--deep"),
    forced: argv.includes("--forced") || argv.includes("--forced-ply"),
    forcedPly:
      value("forced-ply") === undefined
        ? undefined
        : Number(value("forced-ply")),
    forcedList: argv.includes("--forced-list"),
    sentences: argv.includes("--sentences"),
    vision: argv.includes("--vision"),
    recentItems: value("recent-items"),
  };
  if (!args.item === !args.candidates) {
    throw new Error("give exactly one of --item or --candidates");
  }
  return args;
};

/**
 * The fields a candidate (in an item or a day file) has for this script; the
 * image check hands the whole stored entry to storyboard.ts.
 */
type StoredCandidate = Omit<SemanticGame, "source"> & {
  movesCount: number;
  /** pick-daily-candidates.ts: "site", or "lab" for a lab game. */
  source?: "site" | "lab";
};

interface ReadGame {
  game: SemanticGame;
  stored: StoredCandidate;
}

const asGame = (c: StoredCandidate): SemanticGame => ({
  gameId: c.gameId,
  variant: c.variant,
  boardWidth: c.boardWidth,
  boardHeight: c.boardHeight,
  initialState: c.initialState,
  moves: c.moves.map(String),
  seats: c.seats.map((s) => ({
    playerOrder: s.playerOrder,
    kind: s.kind,
    name: s.name,
  })),
  result: c.result,
  ...(c.source === "lab" && { source: "lab" as const }),
});

/** A stored video item, as recentEndings reads it (the app's daily/items). */
export interface StoredItem {
  id: string;
  state: string;
  updatedAt: string;
  /** Null for a video that shows no game (store.mjs, a real-board video). */
  candidate: StoredCandidate | null;
  posts?: Record<string, { ok?: boolean; at?: string } | null>;
}

/**
 * The item states C84 counts (store.mjs ITEM_STATES): in review
 * ("finished"), approved, posting, post-failed and posted. A draft is not
 * yet a video, and a discarded one never posts (VR1 review B1, cycle 14).
 */
const RECENT_STATES = [
  "finished",
  "approved",
  "posting",
  "post-failed",
  "posted",
];

/**
 * The endings of the videos C84 counts: every item in review, approved,
 * posting or post-failed (it will post, whatever its age; VR1 N2), and a
 * posted item for REPEAT_DAYS days from its first post (updatedAt when no
 * post time is stored). Board facts only (gameEnding needs no engine).
 */
export const recentEndings = (
  items: StoredItem[],
  now: number,
): RecentEnding[] =>
  items.flatMap((item) => {
    if (!RECENT_STATES.includes(item.state) || !item.candidate) return [];
    if (!(item.candidate.result as GameResult | undefined)?.reason) return [];
    if (item.state === "posted") {
      const times = Object.values(item.posts ?? {}).flatMap((p) =>
        p?.ok && p.at ? [Date.parse(p.at)] : [],
      );
      const postedAt =
        times.length > 0 ? Math.min(...times) : Date.parse(item.updatedAt);
      if (now - postedAt >= REPEAT_DAYS * 86_400_000) return [];
    }
    const facts = gameFacts(asGame(item.candidate), null, null, null);
    return [
      {
        gameId: item.candidate.gameId,
        itemId: item.id,
        ending: gameEnding(facts, labelGame(facts)),
        boardWidth: item.candidate.boardWidth,
        boardHeight: item.candidate.boardHeight,
      },
    ];
  });

const readRecent = (dir: string): RecentEnding[] =>
  recentEndings(
    readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as StoredItem),
    Date.now(),
  );

const readGames = (args: Args): ReadGame[] => {
  const read = (stored: StoredCandidate) => {
    // A report made before 2026-10-31 has no stored result, and a replay
    // would call a one-move-rule draw a win (FkQKb63y).
    if (!(stored.result as GameResult | undefined)?.reason) {
      throw new Error(
        `${stored.gameId}: the candidate has no stored result; re-make its report with nightly-candidates.sh (code of 2026-10-31 or later)`,
      );
    }
    return { game: asGame(stored), stored };
  };
  if (args.item) {
    const item = JSON.parse(readFileSync(args.item, "utf8")) as {
      candidate: StoredCandidate;
    };
    return [read(item.candidate)];
  }
  const day = JSON.parse(readFileSync(args.candidates!, "utf8")) as {
    ranked: StoredCandidate[];
  };
  return day.ranked
    .filter((c) => args.games.length === 0 || args.games.includes(c.gameId))
    .map(read);
};

const scoreOnGpu = async (games: SemanticGame[], dir: string) => {
  const gpuHost = gpuHostFromEnv("--engine");
  const config = engineConfig(gpuHost);
  const links = new Map<string, EngineLink>();
  try {
    for (const game of games) {
      const engine = evalBarEngineFor(
        config,
        game.variant as Variant,
        game.boardWidth,
        game.boardHeight,
      );
      if (!engine) {
        console.error(`${game.gameId}: no evaluation bar for this board`);
        continue;
      }
      let link = links.get(engine.command);
      if (!link || link.broken) {
        await link?.close();
        link = new EngineLink(gpuHost, engine.command);
        links.set(engine.command, link);
      }
      const t0 = performance.now();
      const scored = await scoreGame(link, {
        ...game,
        winner: game.result.winner ?? null,
      });
      const data: EngineData = {
        botId: engine.botId,
        evaluationsP1: scored.evaluations,
        bestMoves: scored.bestMoves,
        finalFromResult: scored.finalFromResult,
      };
      writeFileSync(
        join(dir, `${game.gameId}.engine.json`),
        JSON.stringify(data),
      );
      console.error(
        `engine scored ${game.gameId} (${game.moves.length} plies) in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
      );
    }
  } finally {
    for (const link of links.values()) await link.close();
  }
};

const readJson = <T>(path: string): T | null =>
  existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;

/** The deep check of each game's missed wins not yet in DIR/<game>.deep.json. */
const deepOnGpu = async (games: SemanticGame[], dir: string) => {
  const gpuHost = gpuHostFromEnv("--deep");
  const command = deepCommand(engineConfig(gpuHost));
  let link: EngineLink | null = null;
  try {
    for (const game of games) {
      const engine = readJson<EngineData>(
        join(dir, `${game.gameId}.engine.json`),
      );
      if (!engine) {
        console.error(`${game.gameId}: no engine scores, no deep check`);
        continue;
      }
      const path = join(dir, `${game.gameId}.deep.json`);
      const stored = readJson<DeepData>(path);
      // Checks at another depth or engine are not this check.
      const data: DeepData =
        stored?.command === command ? stored : { command, checks: [] };
      const todo = missedWinPlies(gameFacts(game, engine, null, null)).filter(
        (ply) => !data.checks.some((c) => c.ply === ply),
      );
      for (const ply of todo) {
        if (!link || link.broken) {
          await link?.close();
          link = new EngineLink(gpuHost, command);
        }
        const t0 = performance.now();
        try {
          data.checks.push(await deepCheck(link, game, ply));
        } catch (error) {
          // One bad ply (an old game today's rules refuse, a timeout) must
          // not stop the scan: it stays unchecked and a later run retries.
          console.error(
            `deep check ${game.gameId} ply ${ply} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
          continue;
        }
        data.checks.sort((a, b) => a.ply - b.ply);
        writeFileSync(path, JSON.stringify(data));
        console.error(
          `deep check ${game.gameId} ply ${ply} in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
        );
      }
    }
  } finally {
    await link?.close();
  }
};

/** The stored forced-win search of a game, current version only. */
const readForced = (dir: string, gameId: string): ForcedWin[] | null => {
  const folder = join(dir, `${gameId}.forced`);
  if (!existsSync(folder)) return null;
  const files = readdirSync(folder).filter((f) => f.endsWith(".json"));
  const found = files
    .map(
      (f) =>
        JSON.parse(readFileSync(join(folder, f), "utf8")) as {
          version: string;
          result: ForcedWin;
        },
    )
    .filter((x) => x.version === FORCED_VERSION)
    .map((x) => x.result)
    .sort((a, b) => a.ply - b.ply);
  // The folder exists once a search ran, so an empty one means every ply
  // was skipped (VR1 N2, cycle 9): "0 of M plies searched", never "not
  // searched". Files of an older version only: not searched (yet).
  return found.length === 0 && files.length > 0 ? null : found;
};

/**
 * The plies of `game` that --forced searches: no stored result, and a puzzle
 * possible (puzzlePlies, from the stored engine scores).
 */
const forcedToDo = (game: SemanticGame, dir: string): number[] => {
  const engine = readJson<EngineData>(join(dir, `${game.gameId}.engine.json`));
  const done = new Set((readForced(dir, game.gameId) ?? []).map((f) => f.ply));
  return puzzlePlies(gameFacts(game, engine, null, null)).filter(
    (ply) => !done.has(ply),
  );
};

/** Searches forcedToDo, or the one ply `only` (always, even if stored). */
const searchForced = (game: SemanticGame, dir: string, only?: number) => {
  const folder = join(dir, `${game.gameId}.forced`);
  mkdirSync(folder, { recursive: true });
  const states = replayDistances(game).states;
  for (const ply of only === undefined ? forcedToDo(game, dir) : [only]) {
    const t0 = performance.now();
    const result = forcedWinAt(
      states[ply],
      ply,
      game.moves[ply],
      FORCED_CAP_MS,
    );
    writeFileSync(
      join(folder, `${ply}.json`),
      JSON.stringify({ version: FORCED_VERSION, result }),
    );
    const s = (performance.now() - t0) / 1000;
    if (s > 1 || result.turns !== null)
      console.error(
        `forced ${game.gameId} ply ${ply}: ${result.timedOut ? "not known (time cap)" : result.turns === null ? "none" : `${result.turns} turns, ${result.winningCount} of ${result.legalCount}`} in ${s.toFixed(1)} s`,
      );
  }
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.out, { recursive: true });
  const read = readGames(args);
  if (args.engine)
    await scoreOnGpu(
      read.map((r) => r.game),
      args.out,
    );
  if (args.forcedList) {
    for (const r of read)
      for (const ply of forcedToDo(r.game, args.out))
        console.log(`${r.game.gameId} ${ply}`);
    return;
  }
  if (args.forced) {
    for (const r of read) searchForced(r.game, args.out, args.forcedPly);
    // One ply of a parallel run writes only its own file.
    if (args.forcedPly !== undefined) return;
  }
  if (args.deep)
    await deepOnGpu(
      read.map((r) => r.game),
      args.out,
    );
  const recent = args.recentItems ? readRecent(args.recentItems) : null;
  for (const { game, stored } of read) {
    const engine = readJson<EngineData>(
      join(args.out, `${game.gameId}.engine.json`),
    );
    const deep = readJson<DeepData>(join(args.out, `${game.gameId}.deep.json`));
    const facts = gameFacts(
      game,
      engine,
      deep,
      readForced(args.out, game.gameId),
    );
    const labels = labelGame(facts);
    const semantics: GameSemantics = args.sentences
      ? writeSentences(facts, labels)
      : { facts, labels, sentences: null, seen: null };
    if (args.vision) {
      // The stored entry, as storyboard.ts reads it, and its tiles.
      const tiles = join(args.out, `${game.gameId}.tiles`);
      mkdirSync(tiles, { recursive: true });
      const candidate = join(tiles, "candidate.json");
      writeFileSync(candidate, JSON.stringify(stored));
      shootTiles(candidate, tiles);
      semantics.seen = checkSeen(semantics, tiles);
    }
    const marks = pickMarks(facts, labels, recent);
    writeFileSync(
      join(args.out, `${game.gameId}.semantics.json`),
      // With its report line: crew.mjs facts and pick print it (pick-marks.mjs).
      JSON.stringify(
        {
          ...semantics,
          marks: { ...marks, out: marksOut(marks), line: pickMarkLine(marks) },
        },
        null,
        1,
      ),
    );
    writeFileSync(
      join(args.out, `${game.gameId}.md`),
      renderTable(semantics, marks),
    );
    const counts = new Map<string, number>();
    for (const p of labels.plies)
      counts.set(p.label, (counts.get(p.label) ?? 0) + 1);
    console.log(
      `${game.gameId}: ${[...counts].map(([l, n]) => `${l} ${n}`).join(", ")}${engine ? "" : " (no engine data)"}`,
    );
    console.log(
      `  ${paceLine(labels.pace, semantics.seen, seatColorsOf(game))}`,
    );
    if (engine)
      console.log(`  ${missedWinLine(labels.missedWins, seatColorsOf(game))}`);
    if (facts.forced)
      console.log(`  ${forcedWinLine(facts, seatColorsOf(game))}`);
    console.log(`  ${pickMarkLine(marks)}`);
  }
};

if (import.meta.main) {
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
