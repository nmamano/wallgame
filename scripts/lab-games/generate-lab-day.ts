/**
 * Plays one day of lab games on the 4090: games between our official bots,
 * with the live bots' own settings, stored as the site's replay body
 * (lab-replay.ts). Board task 6ce83035; Nil, 2026-12-06, ask 652be74a.
 *
 *   bun scripts/lab-games/generate-lab-day.ts \
 *     --config <the bot client config the desktop runs> \
 *     --pairings dw-easy:dw-easy:10:6x6,dw-easy:dw-easy:10:random,dw-transformer:dw-easy:2 \
 *     [--day 2026-12-06] [--out-root ~/nil/wallgame-lab] [--variant standard] \
 *     [--width 8 --height 8] [--seed N] [--kit-commit <sha>]
 *     [--engine-timeout-seconds 600]
 *
 * A pairing is botA:botB:games, then optionally "random" (Random Start) and
 * a board size WxH, in either order. A pairing with no size plays on
 * --width x --height (default 8x8). Wall Game PM, 2026-12-10.
 *
 * NEVER ON WALLGAME.IO. The games are refereed here by the shared GameState;
 * nothing connects to the site, and nothing is a strength run: no Elo fit, and
 * no file goes to deep-wallwars/elo_db.
 *
 * THE LIVE BOTS, NOT A COPY OF THEM. --config is the bot client's config file,
 * and each seat's engine command and naive move rate come from it. The
 * process works from the config's folder, as the bot client does, so the
 * config's relative engine and model paths open the same files the live bots
 * run. Each bot gets its own engine process (the client's shape too), so the
 * lab never shares a process with the live bots and never restarts them.
 *
 * THE NAIVE MOVES ARE THE CLIENT'S. A bot with a naiveMoveRate plays its
 * engine's move, and on a roll below the rate the client's built-in naive
 * policy's move instead (ws-client.ts rollNaiveMove, with the client's own
 * dumb-bot handlers). The only difference: the rolls here are seeded, so a
 * rerun of a day plays the same games.
 *
 * GAMES VARY (info/policy-elo-protocol.md: no fixed deterministic starts).
 * Each game alternates colours within its pairing. A pairing with a naive or
 * noisy side varies from the standard start; a pairing marked ":random" starts
 * every game from a fresh Random Start position. A game whose moves repeat an
 * earlier game of the day is dropped.
 *
 * OUTPUT: <out-root>/<day>/<gameId>.json, one replay body per finished game,
 * and <day>/DONE last, with the counts and the settings. A reader skips a day
 * folder without DONE. A game that does not finish (an engine error, an
 * illegal move, 300 moves) is dropped and counted, and so is a game the site
 * would not store (persistence.ts: ended before both players moved, or no
 * counted result).
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { EngineProcess } from "../../official-custom-bot-client/src/engine-runner";
import {
  configFileSchema,
  type ConfigBot,
} from "../../official-custom-bot-client/src/config-schema";
import {
  handleApplyMove as naiveApply,
  handleEndGameSession as naiveEnd,
  handleEvaluatePosition as naiveEvaluate,
  handleStartGameSession as naiveStart,
} from "../../official-custom-bot-client/src/dumb-bot";
import type {
  EngineRequestV3,
  EngineResponseV3,
} from "../../shared/custom-bot/engine-api";
import { GameState } from "../../shared/domain/game-state";
import {
  BOT_GAME_TIME_CONTROL,
  endedBeforeBothPlayersMoved,
  isCountedResult,
} from "../../shared/domain/game-utils";
import { buildStoredGameClocks } from "../../server/games/stored-rows";
import type {
  GameConfiguration,
  PlayerId,
  Variant,
} from "../../shared/domain/game-types";
import { generateStandardRandomInitialState } from "../../shared/domain/random-start-setup";
import { buildStandardInitialState } from "../../shared/domain/standard-setup";
import {
  buildClassicInitialState,
  generateClassicRandomInitialState,
} from "../../shared/domain/classic-setup";
import { moveFromStandardNotation } from "../../shared/domain/standard-notation";
import {
  buildLabReplayBody,
  labGameId,
  type LabGameRecord,
  type LabSeat,
} from "./lab-replay";

const MOVE_LIMIT = 300;
/**
 * How long one engine request may take before the game is dropped.
 *
 * Ten minutes, not the server's 10 s: a lab search takes 0.3 s or less, but
 * the 4090 freezes every desktop-run job while an Isomux CI run is active
 * (the Warden's ci-yield, CI first) and thaws it 60 s after. Measured
 * 2026-12-06 (task 0a723ea6): freezes of 3.6, 3.7 and 6.2 minutes, and each
 * one dropped a game at the old 60 s. A frozen game now resumes. Ten minutes
 * still leaves a day well inside daily-lab.sh's window (it starts nothing
 * after 11:15 UTC and stops waiting at 11:30).
 */
const SEND_TIMEOUT_MS = 10 * 60_000;
/**
 * The search timeout this run uses: SEND_TIMEOUT_MS, or
 * --engine-timeout-seconds (for a test of the hung-engine path, which
 * should not take ten minutes).
 */
let searchTimeoutMs = SEND_TIMEOUT_MS;
/** The naive policy's "no move" answer; the client then keeps the engine's. */
const PASS_NOTATION = "---";

const arg = (name: string, fallback?: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) return process.argv[i + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`missing --${name}`);
};

/** The benchmark's seeded generator (mulberry32), so reruns replay. */
const makeRng = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export interface Pairing {
  a: string;
  b: string;
  games: number;
  randomStart: boolean;
  width: number;
  height: number;
}

export const parsePairings = (
  spec: string,
  defaultSize: { width: number; height: number },
): Pairing[] =>
  spec.split(",").map((part) => {
    const [a, b, games, ...modifiers] = part.split(":");
    const count = Number(games);
    if (!a || !b || !Number.isInteger(count) || count < 1) {
      throw new Error(
        `bad pairing "${part}": want botA:botB:games[:random][:WxH]`,
      );
    }
    let randomStart = false;
    let size: { width: number; height: number } | null = null;
    for (const modifier of modifiers) {
      const wxh = /^([1-9][0-9]*)x([1-9][0-9]*)$/.exec(modifier);
      if (modifier === "random" && !randomStart) {
        randomStart = true;
      } else if (wxh && size === null) {
        size = { width: Number(wxh[1]), height: Number(wxh[2]) };
      } else {
        throw new Error(`bad pairing modifier "${modifier}" in "${part}"`);
      }
    }
    return { a, b, games: count, randomStart, ...(size ?? defaultSize) };
  });

interface LabBot {
  config: ConfigBot;
  engine: EngineProcess;
  naiveRate: number;
}

/**
 * How long ending a session may take. A healthy engine ends one at once; a
 * longer wait means the engine is hung, and a hung engine must not cost the
 * full search timeout once per session it still holds (Reviewer 1,
 * 2026-12-06, task 263f45bb).
 */
const END_TIMEOUT_MS = 30_000;

/** An engine request that got no answer in time: the engine is hung. */
class EngineTimeout extends Error {}

/**
 * Set once an engine has hung. The day then stops: the engines are killed
 * and the games made so far are kept. A hung engine would otherwise make
 * every later request wait its full timeout, and the job would hold the GPU
 * next to the live bots for hours (task 263f45bb).
 */
interface EngineHealth {
  hung: string | null;
}

const send = async (
  engine: EngineProcess,
  request: EngineRequestV3,
  timeoutMs: number = searchTimeoutMs,
): Promise<EngineResponseV3> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      engine.send(request),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new EngineTimeout(
                `engine timeout on ${request.type} (${request.bgsId}) after ${timeoutMs / 1000} s`,
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

const expectSuccess = (response: EngineResponseV3, what: string): void => {
  if (!("success" in response) || !response.success) {
    throw new Error(
      `${what} failed: ${"error" in response ? response.error : "no success"}`,
    );
  }
};

const gameConfig = (
  variant: Variant,
  width: number,
  height: number,
  randomStart: boolean,
  rng: () => number,
): GameConfiguration => {
  const variantConfig =
    variant === "classic"
      ? randomStart
        ? generateClassicRandomInitialState(width, height, rng)
        : buildClassicInitialState(width, height)
      : randomStart
        ? generateStandardRandomInitialState(width, height, rng)
        : buildStandardInitialState(width, height);
  return {
    variant,
    randomStart,
    timeControl: BOT_GAME_TIME_CONTROL,
    rated: false,
    boardWidth: width,
    boardHeight: height,
    variantConfig,
  };
};

type GameEnd =
  | { kind: "finished"; record: LabGameRecord; engineMs: number }
  | { kind: "dropped"; reason: string };

/** Plays one game. Every session it opens is closed before it returns. */
const playGame = async (
  gameId: string,
  seats: Record<PlayerId, LabBot>,
  config: GameConfiguration,
  roll: () => number,
  health: EngineHealth,
): Promise<GameEnd> => {
  const startedAtMs = Date.now();
  let referee = new GameState(config, startedAtMs);
  const bgsConfig = {
    variant: config.variant,
    boardWidth: config.boardWidth,
    boardHeight: config.boardHeight,
    initialState: referee.getInitialState(),
  };
  const ids: Record<PlayerId, string> = {
    1: `${gameId}-p1`,
    2: `${gameId}-p2`,
  };
  const naiveOpen = new Set<PlayerId>();
  const opened: PlayerId[] = [];
  let engineMs = 0;
  try {
    for (const playerId of [1, 2] as const) {
      const seat = seats[playerId];
      const started = await send(seat.engine, {
        type: "start_game_session",
        bgsId: ids[playerId],
        botId: seat.config.botId,
        config: bgsConfig,
      });
      expectSuccess(started, `P${playerId} session start`);
      opened.push(playerId);
      if (seat.naiveRate > 0) {
        const shadow = naiveStart({
          type: "start_game_session",
          bgsId: `${ids[playerId]}-naive`,
          botId: seat.config.botId,
          config: bgsConfig,
        });
        if (shadow.success) naiveOpen.add(playerId);
      }
    }

    const moves: string[] = [];
    for (let ply = 0; referee.status === "playing"; ply++) {
      if (ply >= MOVE_LIMIT) return { kind: "dropped", reason: "move-limit" };
      const mover = referee.turn;
      const seat = seats[mover];
      const t0 = performance.now();
      const evaluated = await send(seat.engine, {
        type: "evaluate_position",
        bgsId: ids[mover],
        expectedPly: ply,
      });
      engineMs += performance.now() - t0;
      if (evaluated.type !== "evaluate_response" || !evaluated.success) {
        return {
          kind: "dropped",
          reason: `engine evaluate failed at ply ${ply}`,
        };
      }
      let move = evaluated.bestMove;
      // The client's swap (ws-client.ts rollNaiveMove): roll, ask the naive
      // policy, and keep the engine's move when it has none.
      if (naiveOpen.has(mover) && roll() < seat.naiveRate) {
        const naive = naiveEvaluate({
          type: "evaluate_position",
          bgsId: `${ids[mover]}-naive`,
          expectedPly: ply,
        });
        if (!naive.success) {
          naiveOpen.delete(mover);
        } else if (naive.bestMove && naive.bestMove !== PASS_NOTATION) {
          move = naive.bestMove;
        }
      }
      try {
        referee = referee.applyGameAction({
          kind: "move",
          move: moveFromStandardNotation(move, config.boardHeight),
          playerId: mover,
          timestamp: startedAtMs,
        });
      } catch (error) {
        return {
          kind: "dropped",
          reason: `illegal move ${move} at ply ${ply}: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
      moves.push(move);
      for (const playerId of [1, 2] as const) {
        const applied = await send(seats[playerId].engine, {
          type: "apply_move",
          bgsId: ids[playerId],
          expectedPly: ply,
          move,
        });
        expectSuccess(applied, `P${playerId} apply_move at ply ${ply}`);
        if (naiveOpen.has(playerId)) {
          const shadow = naiveApply({
            type: "apply_move",
            bgsId: `${ids[playerId]}-naive`,
            expectedPly: ply,
            move,
          });
          if (!shadow.success) naiveOpen.delete(playerId);
        }
      }
    }
    // The site stores neither of these (persistence.ts), so neither is a game.
    if (endedBeforeBothPlayersMoved(referee.moveCount)) {
      return { kind: "dropped", reason: "ended before both players moved" };
    }
    if (!isCountedResult(referee.result)) {
      return { kind: "dropped", reason: "no counted result" };
    }
    const labSeat = (playerId: PlayerId): LabSeat => ({
      botId: seats[playerId].config.botId,
      name: seats[playerId].config.name,
      appearance: seats[playerId].config.appearance,
    });
    return {
      kind: "finished",
      engineMs,
      record: {
        gameId,
        startedAtMs,
        config,
        moves,
        result: referee.result,
        clocks: buildStoredGameClocks(gameId, referee),
        seats: { 1: labSeat(1), 2: labSeat(2) },
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (error instanceof EngineTimeout) health.hung = reason;
    return { kind: "dropped", reason };
  } finally {
    // A hung engine gets no more requests: the day stops and kills it.
    for (const playerId of health.hung ? [] : opened) {
      await send(
        seats[playerId].engine,
        { type: "end_game_session", bgsId: ids[playerId] },
        END_TIMEOUT_MS,
      ).catch((error: unknown) => {
        if (error instanceof EngineTimeout) health.hung = error.message;
      });
    }
    for (const playerId of [1, 2] as const) {
      naiveEnd({ type: "end_game_session", bgsId: `${ids[playerId]}-naive` });
    }
  }
};

/**
 * The most memory this job has used, in bytes: the cgroup v2 memory.peak of
 * the desktop-run unit this process runs in, which also holds the engines.
 * Read before the process exits, because the unit and its numbers are gone
 * after (Reviewer 1 N1, 2026-12-06: desktop-run caps the job at 4G). Null
 * where the cgroup does not say (another box, cgroup v1).
 */
export const memoryPeakBytes = (): number | null => {
  try {
    const line = readFileSync("/proc/self/cgroup", "utf8")
      .split("\n")
      .find((entry) => entry.startsWith("0::"));
    if (!line) return null;
    const peak = Number(
      readFileSync(`/sys/fs/cgroup${line.slice(3)}/memory.peak`, "utf8"),
    );
    return Number.isFinite(peak) ? peak : null;
  } catch {
    return null;
  }
};

/** Writes a file whole or not at all: a reader never sees half a game. */
const writeWhole = (path: string, text: string): void => {
  writeFileSync(`${path}.part`, text);
  renameSync(`${path}.part`, path);
};

const main = async (): Promise<void> => {
  const configPath = resolve(arg("config"));
  const config = configFileSchema.parse(
    JSON.parse(readFileSync(configPath, "utf8")),
  );
  const day = arg("day", new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`bad --day ${day}`);
  const outRoot = resolve(
    arg("out-root", join(homedir(), "nil", "wallgame-lab")),
  );
  const variant = arg("variant", "standard") as Variant;
  if (variant !== "standard" && variant !== "classic") {
    throw new Error(`lab games support standard and classic, not ${variant}`);
  }
  const width = Number(arg("width", "8"));
  const height = Number(arg("height", "8"));
  const seed = Number(arg("seed", day.replaceAll("-", "")));
  const pairings = parsePairings(arg("pairings"), { width, height });
  const kitCommit = arg("kit-commit", "unknown");
  searchTimeoutMs =
    Number(arg("engine-timeout-seconds", String(SEND_TIMEOUT_MS / 1000))) *
    1000;
  if (!(searchTimeoutMs > 0)) throw new Error("bad --engine-timeout-seconds");

  const dayDir = join(outRoot, day);
  if (existsSync(join(dayDir, "DONE"))) {
    throw new Error(`${dayDir} is already complete; pick another --day`);
  }
  mkdirSync(dayDir, { recursive: true });
  // A run that stopped before DONE left game files this run may not write
  // again, and a reader takes every game file: the folder starts empty.
  for (const name of readdirSync(dayDir)) {
    if (name.startsWith(`lab-${day}-`)) unlinkSync(join(dayDir, name));
  }

  const botsById = new Map(config.bots.map((bot) => [bot.botId, bot]));
  const usedIds = [...new Set(pairings.flatMap((p) => [p.a, p.b]))];
  for (const botId of usedIds) {
    const bot = botsById.get(botId);
    if (!bot) throw new Error(`no bot ${botId} in ${configPath}`);
    if (!config.engineCommands[botId]) {
      throw new Error(`bot ${botId} has no engine command in ${configPath}`);
    }
    if (!Object.keys(bot.variants).includes(variant)) {
      throw new Error(`bot ${botId} does not play ${variant}`);
    }
  }

  // The client's working folder, so the config's relative paths resolve the
  // way they do for the live bots.
  process.chdir(dirname(configPath));
  const bots = new Map<string, LabBot>();
  const wallStart = Date.now();
  let engineMs = 0;
  const written: string[] = [];
  const dropped: { gameId: string; reason: string }[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  const health: EngineHealth = { hung: null };
  /** Writes a finished game, unless it repeats an earlier game of the day. */
  const keepGame = (
    gameId: string,
    end: Extract<GameEnd, { kind: "finished" }>,
  ): void => {
    engineMs += end.engineMs;
    const key = JSON.stringify([
      end.record.config.variantConfig,
      end.record.moves,
    ]);
    if (seen.has(key)) {
      duplicates += 1;
      console.error(`${gameId} dropped: repeats an earlier game`);
      return;
    }
    seen.add(key);
    const body = buildLabReplayBody(end.record);
    writeWhole(join(dayDir, `${gameId}.json`), JSON.stringify(body));
    written.push(gameId);
    const { seats, moves, result } = end.record;
    console.error(
      `${gameId} ${seats[1].name} vs ${seats[2].name}: ` +
        `${moves.length} moves, winner P${result.winner ?? "-"} ` +
        `(${result.reason}), engine ${(end.engineMs / 1000).toFixed(1)} s`,
    );
  };
  try {
    for (const botId of usedIds) {
      bots.set(botId, {
        config: botsById.get(botId)!,
        engine: await EngineProcess.spawn(
          config.engineCommands[botId],
          `lab-${botId}`,
        ),
        naiveRate: botsById.get(botId)!.naiveMoveRate ?? 0,
      });
    }
    let index = 0;
    day: for (const pairing of pairings) {
      for (let g = 0; g < pairing.games; g++) {
        index += 1;
        const gameId = labGameId(day, index);
        const aIsP1 = g % 2 === 0;
        const seats: Record<PlayerId, LabBot> = {
          1: bots.get(aIsP1 ? pairing.a : pairing.b)!,
          2: bots.get(aIsP1 ? pairing.b : pairing.a)!,
        };
        const rng = makeRng(seed * 1_000_003 + index);
        const end = await playGame(
          gameId,
          seats,
          gameConfig(
            variant,
            pairing.width,
            pairing.height,
            pairing.randomStart,
            rng,
          ),
          rng,
          health,
        );
        if (end.kind === "dropped") {
          dropped.push({ gameId, reason: end.reason });
          console.error(`${gameId} dropped: ${end.reason}`);
        } else {
          keepGame(gameId, end);
        }
        // Last, so a game that finished before its engine hung is kept.
        if (health.hung) {
          console.error(`stopping the day: ${health.hung}`);
          break day;
        }
      }
    }
  } finally {
    for (const bot of bots.values()) bot.engine.kill();
  }
  const done = {
    day,
    games: written.length,
    gameIds: written,
    dropped,
    duplicates,
    // Each pairing names its board size (width, height).
    pairings,
    variant,
    seed,
    config: configPath,
    engineCommands: Object.fromEntries(
      usedIds.map((id) => [id, config.engineCommands[id]]),
    ),
    naiveMoveRates: Object.fromEntries(
      usedIds.map((id) => [id, bots.get(id)?.naiveRate ?? 0]),
    ),
    kitCommit,
    wallSeconds: Math.round((Date.now() - wallStart) / 1000),
    engineSeconds: Math.round(engineMs / 1000),
    /** Why the day ended before its last game (a hung engine), or null. */
    stoppedEarly: health.hung,
    memoryPeakBytes: memoryPeakBytes(),
  };
  writeWhole(join(dayDir, "DONE"), `${JSON.stringify(done, null, 1)}\n`);
  console.log(
    JSON.stringify({
      day,
      games: written.length,
      dropped: dropped.length,
      duplicates,
      wallSeconds: done.wallSeconds,
      engineSeconds: done.engineSeconds,
      stoppedEarly: done.stoppedEarly,
      memoryPeakBytes: done.memoryPeakBytes,
    }),
  );
};

if (import.meta.main) {
  main().then(
    () => process.exit(0),
    (error) => {
      console.error("FATAL", error);
      process.exit(1);
    },
  );
}
