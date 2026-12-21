/**
 * A lab game's stored form: the exact body GET /api/games/:id answers for a
 * finished site game, plus `source: "lab"` (board task 6ce83035).
 *
 * Lab games are games between our official bots, played on the 4090 for the
 * daily videos and never on wallgame.io (Nil, 2026-12-06, ask 652be74a). The
 * video tools already read the site's replay body, so a lab game is stored in
 * that shape and nothing reads a second one (Wall Game PM, 2026-12-06: one file
 * per game, the replay body only).
 *
 * THE BODY IS BUILT BY THE SITE'S OWN CODE. The record below becomes the rows
 * the site would have stored for this game (games, game_details, game_players,
 * with the seat columns from stored-rows.ts), and the site's assembler
 * (assembleReplayGame) turns them into the body. So a field the site adds or
 * changes reaches lab games too, and a lab body cannot drift from a site body.
 *
 * What makes it a bot game, as the site stores one: the "unlimited" time
 * control, whose clocks the site stores as 0 for both sides after every move
 * (buildStoredGameClocks), matchType "friend", unrated, each seat a "bot" with
 * the bot's configured name and looks and no rating. P1 is the host. No
 * shareUrl: a lab game has no page.
 */
import type { BotAppearance } from "../../shared/contracts/custom-bot-protocol";
import type { StoredGameClocks } from "../../shared/contracts/game-clocks";
import type { ResolveGameAccessResponse } from "../../shared/contracts/games";
import type {
  GameConfiguration,
  GameResult,
  PlayerId,
} from "../../shared/domain/game-types";
import {
  assembleReplayGame,
  type ReplayPlayerRow,
} from "../../server/db/replay-assembly";
import {
  buildOutcomeRank,
  normalizeAppearance,
} from "../../server/games/stored-rows";
import { mapBotAppearance } from "../../shared/domain/bot-appearance";

/** A lab game id: "lab-<UTC day>-<two-digit number>", never a site id. */
export const LAB_GAME_ID = /^lab-\d{4}-\d{2}-\d{2}-\d{2,}$/;

export const labGameId = (day: string, index: number): string =>
  `lab-${day}-${String(index).padStart(2, "0")}`;

/** One seat of a lab game: an official bot as the bot client configures it. */
export interface LabSeat {
  /** The bot's id in the bot client config, e.g. "dw-transformer". */
  botId: string;
  /** The bot's site name, e.g. "Superhuman Bot". */
  name: string;
  appearance?: BotAppearance;
}

/** What the generator records about one finished lab game. */
export interface LabGameRecord {
  gameId: string;
  startedAtMs: number;
  config: GameConfiguration;
  /** Standard notation, one entry per move. */
  moves: string[];
  /** The referee's result. A lab game is only kept when it finished. */
  result: GameResult;
  /** The referee's clocks, as the site stores them (buildStoredGameClocks). */
  clocks: StoredGameClocks | null;
  seats: Record<PlayerId, LabSeat>;
}

export type LabReplayBody = Extract<
  ResolveGameAccessResponse,
  { kind: "replay" }
> & { source: "lab" };

export const buildLabReplayBody = (record: LabGameRecord): LabReplayBody => {
  if (!LAB_GAME_ID.test(record.gameId)) {
    throw new Error(`not a lab game id: ${record.gameId}`);
  }
  const { config, moves, result } = record;
  const seatRow = (playerId: PlayerId): ReplayPlayerRow => {
    const seat = record.seats[playerId];
    return {
      gameId: record.gameId,
      playerOrder: playerId,
      playerRole: playerId === 1 ? "host" : "joiner",
      playerConfigType: "bot",
      displayName: seat.name,
      ratingAtStart: null,
      ...normalizeAppearance(mapBotAppearance(seat.appearance)),
      outcomeRank: buildOutcomeRank(result.winner, playerId),
      outcomeReason: result.reason,
    };
  };
  const replay = assembleReplayGame(
    {
      gameId: record.gameId,
      puzzleId: null,
      puzzleGameId: null,
      puzzlePly: null,
      variant: config.variant,
      timeControl: config.timeControl.preset ?? "custom",
      rated: config.rated,
      matchType: "friend",
      boardWidth: config.boardWidth,
      boardHeight: config.boardHeight,
      startedAt: new Date(record.startedAtMs),
      views: 0,
      movesCount: moves.length,
      seriesId: null,
      rematchNumber: null,
    },
    {
      gameId: record.gameId,
      configParameters: {
        timeControl: config.timeControl,
        randomStart: config.randomStart,
        initialState: config.variantConfig,
      },
      moves,
      clocks: record.clocks,
      resignCause: null,
    },
    [seatRow(1), seatRow(2)],
    [],
  );
  return {
    kind: "replay",
    gameId: record.gameId,
    matchType: replay.matchStatus.matchType,
    matchStatus: replay.matchStatus,
    state: replay.state,
    views: replay.views,
    source: "lab",
  };
};
