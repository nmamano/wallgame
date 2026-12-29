import { db } from "./index";
import { gamesTable } from "./schema/games";
import { gameDetailsTable } from "./schema/game-details";
import { gamePlayersTable } from "./schema/game-players";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  sql,
  type SQL,
} from "drizzle-orm";
import type {
  StoredGame,
  StoredSeats,
} from "../../shared/domain/game-position-puzzle";
import type { PlayerId } from "../../shared/domain/game-types";
import {
  BOARD_SIZE_AREA_MEDIUM_MAX,
  BOARD_SIZE_AREA_SMALL_MAX,
  civilDayIn,
  densifyPastGamesActivity,
  pastGamesActivityDays,
  shiftCivilDay,
} from "../../shared/domain/past-games";
import type {
  PastGamesActivityResponse,
  PastGamesFilter,
  PastGamePlayerKind,
  PastGamesResponse,
} from "../../shared/contracts/games";
import { classifyPastGamePlayer } from "./past-game-player-kind";
import type { SeriesStandingRow } from "./replay-match-score";
import {
  assembleReplayGame,
  parseStoredVariant,
  storedAppearance,
  storedGameConfig,
  type ReplayGameData,
  type ReplayGameRow,
  type ReplayPlayerRow,
} from "./replay-assembly";

/**
 * A puzzle attempt is solo practice, not match history: Past Games and the
 * showcase leave it out. Every such filter uses this one condition.
 */
const isNotPuzzleAttempt = (): SQL =>
  and(isNull(gamesTable.puzzleId), isNull(gamesTable.puzzleGameId))!;

const replayGameSelect = {
  gameId: gamesTable.gameId,
  variant: gamesTable.variant,
  timeControl: gamesTable.timeControl,
  rated: gamesTable.rated,
  matchType: gamesTable.matchType,
  boardWidth: gamesTable.boardWidth,
  boardHeight: gamesTable.boardHeight,
  startedAt: gamesTable.startedAt,
  views: gamesTable.views,
  movesCount: gamesTable.movesCount,
  puzzleId: gamesTable.puzzleId,
  puzzleGameId: gamesTable.puzzleGameId,
  puzzlePly: gamesTable.puzzlePly,
  seriesId: gamesTable.seriesId,
  rematchNumber: gamesTable.rematchNumber,
};

/**
 * Details and players for a set of games, fetched by id so a batch of N games
 * costs two queries rather than 2N. Selecting gameId lets the rows be grouped
 * back onto their game in memory.
 */
const fetchReplayDetails = (gameIds: string[]) =>
  db
    .select({
      gameId: gameDetailsTable.gameId,
      configParameters: gameDetailsTable.configParameters,
      moves: gameDetailsTable.moves,
      clocks: gameDetailsTable.clocks,
      resignCause: gameDetailsTable.resignCause,
    })
    .from(gameDetailsTable)
    .where(inArray(gameDetailsTable.gameId, gameIds));

const fetchReplayPlayers = (gameIds: string[]) =>
  db
    .select({
      gameId: gamePlayersTable.gameId,
      playerOrder: gamePlayersTable.playerOrder,
      playerRole: gamePlayersTable.playerRole,
      playerConfigType: gamePlayersTable.playerConfigType,
      displayName: gamePlayersTable.displayName,
      ratingAtStart: gamePlayersTable.ratingAtStart,
      pawnColor: gamePlayersTable.pawnColor,
      catSkin: gamePlayersTable.catSkin,
      outcomeRank: gamePlayersTable.outcomeRank,
      outcomeReason: gamePlayersTable.outcomeReason,
    })
    .from(gamePlayersTable)
    .where(inArray(gamePlayersTable.gameId, gameIds));

/**
 * Every stored game of the given series, with each player's role and result.
 * One query for the whole batch, like the two above.
 */
const fetchSeriesStandings = (seriesIds: string[]) =>
  db
    .select({
      seriesId: gamesTable.seriesId,
      gameId: gamesTable.gameId,
      rematchNumber: gamesTable.rematchNumber,
      playerRole: gamePlayersTable.playerRole,
      outcomeRank: gamePlayersTable.outcomeRank,
    })
    .from(gamesTable)
    .innerJoin(gamePlayersTable, eq(gamePlayersTable.gameId, gamesTable.gameId))
    .where(inArray(gamesTable.seriesId, seriesIds));

// What to do with a stored game the current rules can no longer replay. `assembleReplayGame`
// throws on one, and the choice is not a detail of the batch - it is the caller's, so it is
// required rather than defaulted. A caller asked for ONE specific game must fail loudly, because
// there is nothing else to return. A caller filling a decorative list must not: a single bad row
// out of thousands took the whole showcase down roughly 8% of the time (board task eeaab7c1).
type UnreplayableGamePolicy = "throw" | "skip";

const buildReplayGamesFromRows = async (
  games: ReplayGameRow[],
  onUnreplayable: UnreplayableGamePolicy,
): Promise<ReplayGameData[]> => {
  if (games.length === 0) {
    return [];
  }

  const gameIds = games.map((game) => game.gameId);
  const seriesIds = [
    ...new Set(
      games
        .map((game) => game.seriesId)
        .filter((seriesId): seriesId is string => seriesId !== null),
    ),
  ];
  const [details, players, standings] = await Promise.all([
    fetchReplayDetails(gameIds),
    fetchReplayPlayers(gameIds),
    seriesIds.length > 0 ? fetchSeriesStandings(seriesIds) : [],
  ]);
  const standingsBySeriesId = new Map<string, SeriesStandingRow[]>();
  for (const row of standings) {
    if (row.seriesId === null) continue;
    const existing = standingsBySeriesId.get(row.seriesId);
    if (existing) {
      existing.push(row);
    } else {
      standingsBySeriesId.set(row.seriesId, [row]);
    }
  }

  const detailsByGameId = new Map(details.map((row) => [row.gameId, row]));
  const playersByGameId = new Map<string, ReplayPlayerRow[]>();
  for (const player of players) {
    const existing = playersByGameId.get(player.gameId);
    if (existing) {
      existing.push(player);
    } else {
      playersByGameId.set(player.gameId, [player]);
    }
  }

  const built: ReplayGameData[] = [];
  for (const game of games) {
    try {
      built.push(
        assembleReplayGame(
          game,
          detailsByGameId.get(game.gameId),
          playersByGameId.get(game.gameId) ?? [],
          (game.seriesId !== null
            ? standingsBySeriesId.get(game.seriesId)
            : undefined) ?? [],
        ),
      );
    } catch (error) {
      if (onUnreplayable === "throw") {
        throw error;
      }
      // assembleReplayGame has already logged the id, the moves and the initial state, which is
      // what a fix needs; this line only records that the batch carried on without it.
      console.error(
        `Skipping unreplayable game ${game.gameId} (${built.length}/${games.length} built so far)`,
      );
    }
  }

  return built;
};

const buildReplayGameFromRow = async (
  game: ReplayGameRow,
): Promise<ReplayGameData> => {
  const [built] = await buildReplayGamesFromRows([game], "throw");
  return built;
};

export const getReplayGame = async (
  gameId: string,
): Promise<ReplayGameData | null> => {
  const [game] = await db
    .update(gamesTable)
    .set({
      views: sql`${gamesTable.views} + 1`,
    })
    .where(eq(gamesTable.gameId, gameId))
    .returning(replayGameSelect);

  if (!game) {
    return null;
  }

  return buildReplayGameFromRow(game);
};

/**
 * Like getReplayGame but without incrementing the view counter.
 * Used by the eval bar to load game data without side effects.
 */
export const getReplayGameReadonly = async (
  gameId: string,
): Promise<ReplayGameData | null> => {
  const [game] = await db
    .select(replayGameSelect)
    .from(gamesTable)
    .where(eq(gamesTable.gameId, gameId))
    .limit(1);

  if (!game) {
    return null;
  }

  return buildReplayGameFromRow(game);
};

/**
 * A stored game's configuration and moves, for a puzzle from one of its
 * positions (game-position-puzzle.ts). Null when no such game is stored. Reads
 * only; the view counter is not touched.
 */
export const getStoredGame = async (
  gameId: string,
): Promise<{ game: StoredGame; seats: StoredSeats } | null> => {
  const [game] = await db
    .select(replayGameSelect)
    .from(gamesTable)
    .where(eq(gamesTable.gameId, gameId))
    .limit(1);
  if (!game) return null;
  const [[details], players] = await Promise.all([
    fetchReplayDetails([gameId]),
    fetchReplayPlayers([gameId]),
  ]);
  const seat = (playerId: PlayerId) => {
    const player = players.find((row) => row.playerOrder === playerId);
    return player
      ? {
          isBot: player.playerConfigType === "bot",
          appearance: storedAppearance(player),
        }
      : null;
  };
  const p1 = seat(1);
  const p2 = seat(2);
  if (!details || !p1 || !p2) return null;
  const moves = Array.isArray(details.moves) ? details.moves.map(String) : [];
  return {
    game: { config: storedGameConfig(game, details), moves },
    seats: { 1: p1, 2: p2 },
  };
};

export const getRandomShowcaseGames = async (
  count: number,
): Promise<ReplayGameData[]> => {
  const games = await db
    .select(replayGameSelect)
    .from(gamesTable)
    .where(and(gte(gamesTable.movesCount, 10), isNotPuzzleAttempt()))
    .orderBy(sql`random()`)
    .limit(count);

  return buildReplayGamesFromRows(games, "skip");
};

/**
 * Every condition that decides which games Past Games is about - the base
 * exclusions plus the caller's filters.
 *
 * Shared by the listing and the activity plot on purpose. "The plot shows the
 * same games as the list" is a promise that two hand-maintained WHERE clauses
 * would break the first time a filter was added to one of them; here a new
 * filter reaches both projections or neither. Its input is the shared filter
 * schema's own type, so the field list cannot drift from the API either.
 *
 * Note this is the *selection*, not the window: the plot's 90-day bound is
 * specific to that projection and is applied by its own query.
 */
const buildPastGamesConditions = (args: PastGamesFilter): SQL[] => {
  // Puzzle attempts are solo practice, not match history - they never
  // appear in Past Games.
  const conditions: SQL[] = [
    gte(gamesTable.movesCount, 2),
    isNotPuzzleAttempt(),
  ];

  if (args.variant) {
    conditions.push(eq(gamesTable.variant, args.variant));
  }

  if (args.rated) {
    conditions.push(eq(gamesTable.rated, args.rated === "yes"));
  }

  if (args.timeControl) {
    conditions.push(eq(gamesTable.timeControl, args.timeControl));
  }

  if (args.boardSize) {
    const area = sql`${gamesTable.boardWidth} * ${gamesTable.boardHeight}`;
    if (args.boardSize === "small") {
      conditions.push(sql`${area} <= ${BOARD_SIZE_AREA_SMALL_MAX}`);
    } else if (args.boardSize === "medium") {
      conditions.push(
        sql`${area} > ${BOARD_SIZE_AREA_SMALL_MAX} AND ${area} <= ${BOARD_SIZE_AREA_MEDIUM_MAX}`,
      );
    } else {
      conditions.push(sql`${area} > ${BOARD_SIZE_AREA_MEDIUM_MAX}`);
    }
  }

  if (args.dateFrom) {
    conditions.push(gte(gamesTable.startedAt, args.dateFrom));
  }

  if (args.dateTo) {
    conditions.push(lte(gamesTable.startedAt, args.dateTo));
  }

  if (args.minElo != null || args.maxElo != null) {
    // Both limits are about the same player. bigint: the filter takes any whole
    // number, and one that the integer column cannot hold is an error in a plain
    // comparison.
    const inRange = and(
      sql`gp_elo.game_id = ${gamesTable.gameId}`,
      args.minElo != null
        ? sql`gp_elo.rating_at_start >= ${args.minElo}::bigint`
        : undefined,
      args.maxElo != null
        ? sql`gp_elo.rating_at_start <= ${args.maxElo}::bigint`
        : undefined,
    );
    conditions.push(
      sql`EXISTS (SELECT 1 FROM ${gamePlayersTable} gp_elo WHERE ${inRange})`,
    );
  }

  // Normalized here rather than at the route, so both projections match names
  // the same way however they were called.
  const playerFilter = (playerName: string) =>
    sql`EXISTS (
      SELECT 1 FROM ${gamePlayersTable} gp_filter
      WHERE gp_filter.game_id = ${gamesTable.gameId}
        AND lower(gp_filter.display_name) = ${playerName.trim().toLowerCase()}
    )`;

  if (args.player1) {
    conditions.push(playerFilter(args.player1));
  }

  if (args.player2) {
    conditions.push(playerFilter(args.player2));
  }

  return conditions;
};

export const queryPastGames = async (
  args: PastGamesFilter & { page: number; pageSize: number },
): Promise<PastGamesResponse> => {
  const whereClause = and(...buildPastGamesConditions(args));
  const limit = args.pageSize + 1;
  const offset = (args.page - 1) * args.pageSize;

  const games = await db
    .select({
      gameId: gamesTable.gameId,
      variant: gamesTable.variant,
      rated: gamesTable.rated,
      timeControl: gamesTable.timeControl,
      boardWidth: gamesTable.boardWidth,
      boardHeight: gamesTable.boardHeight,
      startedAt: gamesTable.startedAt,
      movesCount: gamesTable.movesCount,
      views: gamesTable.views,
      configParameters: gameDetailsTable.configParameters,
    })
    .from(gamesTable)
    .leftJoin(gameDetailsTable, eq(gameDetailsTable.gameId, gamesTable.gameId))
    .where(whereClause)
    .orderBy(desc(gamesTable.startedAt))
    .limit(limit)
    .offset(offset);

  const hasMore = games.length > args.pageSize;
  const pageGames = hasMore ? games.slice(0, args.pageSize) : games;
  const gameIds = pageGames.map((game) => game.gameId);

  const players =
    gameIds.length > 0
      ? await db
          .select({
            gameId: gamePlayersTable.gameId,
            playerOrder: gamePlayersTable.playerOrder,
            displayName: gamePlayersTable.displayName,
            playerConfigType: gamePlayersTable.playerConfigType,
            userId: gamePlayersTable.userId,
            ratingAtStart: gamePlayersTable.ratingAtStart,
            outcomeRank: gamePlayersTable.outcomeRank,
            outcomeReason: gamePlayersTable.outcomeReason,
          })
          .from(gamePlayersTable)
          .where(inArray(gamePlayersTable.gameId, gameIds))
      : [];

  const playersByGame = new Map<
    string,
    {
      playerOrder: number;
      displayName: string;
      playerKind: PastGamePlayerKind;
      ratingAtStart: number | null;
      outcomeRank: number;
      outcomeReason: string;
    }[]
  >();

  players.forEach((player) => {
    const entry = {
      playerOrder: player.playerOrder,
      displayName: player.displayName,
      playerKind: classifyPastGamePlayer(
        player.playerConfigType,
        player.userId,
        player.displayName,
      ),
      ratingAtStart: player.ratingAtStart,
      outcomeRank: player.outcomeRank,
      outcomeReason: player.outcomeReason,
    };
    const list = playersByGame.get(player.gameId) ?? [];
    list.push(entry);
    playersByGame.set(player.gameId, list);
  });

  return {
    games: pageGames.map((game) => {
      const stored = game.configParameters as { randomStart?: boolean } | null;
      const variant = parseStoredVariant(game.variant);
      return {
        gameId: game.gameId,
        variant,
        randomStart: stored?.randomStart ?? false,
        rated: game.rated,
        timeControl: game.timeControl,
        boardWidth: game.boardWidth,
        boardHeight: game.boardHeight,
        movesCount: game.movesCount,
        startedAt: game.startedAt.getTime(),
        views: game.views,
        players: (playersByGame.get(game.gameId) ?? [])
          .sort((a, b) => a.playerOrder - b.playerOrder)
          .map((player) => ({
            ...player,
            playerOrder: player.playerOrder as PlayerId,
          })),
      };
    }),
    page: args.page,
    pageSize: args.pageSize,
    hasMore,
  };
};

/**
 * The same selection as `queryPastGames`, counted per calendar day over the
 * fixed activity window instead of paged. Paging deliberately has no effect
 * here: the plot is about every matching game, not the page you are looking at.
 *
 * Days are the reader's own days, in the time zone the browser reported. One
 * anchor day is derived from `at` and then used for BOTH the query bounds and
 * the buckets, so the two cannot land on opposite sides of a midnight - the
 * boundaries are civil dates handed to Postgres, which resolves them against
 * the zone's real offset and so stays correct across a DST change inside the
 * window.
 */
export const queryPastGamesActivity = async (
  args: PastGamesFilter & { timeZone: string },
  at: Date,
): Promise<PastGamesActivityResponse> => {
  const { timeZone } = args;
  const anchorDay = civilDayIn(at, timeZone);
  const days = pastGamesActivityDays(anchorDay);
  const firstDay = days[0];
  // Exclusive: the midnight that opens tomorrow, which also drops any row
  // stamped in the future.
  const endDay = shiftCivilDay(anchorDay, 1);

  const dayExpr = sql`to_char(${gamesTable.startedAt} AT TIME ZONE ${timeZone}, 'YYYY-MM-DD')`;

  const rows = await db
    .select({
      date: sql<string>`${dayExpr}`.as("day"),
      count: sql<number>`count(*)::int`,
    })
    .from(gamesTable)
    .where(
      and(
        ...buildPastGamesConditions(args),
        sql`${gamesTable.startedAt} >= (${firstDay}::timestamp AT TIME ZONE ${timeZone})`,
        sql`${gamesTable.startedAt} < (${endDay}::timestamp AT TIME ZONE ${timeZone})`,
      ),
    )
    // Grouped by the output alias, not by repeating the expression: the zone is
    // a bound parameter, so emitting `dayExpr` twice yields two different
    // placeholders ($1 and $3) and Postgres cannot see them as the same value.
    .groupBy(sql`"day"`);

  const countsByDay = new Map(rows.map((row) => [row.date, row.count]));
  const buckets = densifyPastGamesActivity(countsByDay, anchorDay);

  // Counted twice on purpose, from the two sides that must agree: the rows the
  // database matched, and the buckets the chart will draw. Deriving the total
  // from the buckets would make "every matching game has a column" true by
  // construction, so a window that admitted a day the densifier cannot
  // represent would silently drop those games instead of showing up here.
  const rowTotal = rows.reduce((sum, row) => sum + row.count, 0);
  const bucketTotal = buckets.reduce((sum, day) => sum + day.count, 0);
  if (rowTotal !== bucketTotal) {
    throw new Error(
      `Past games activity window and buckets disagree: ${rowTotal} matched rows vs ${bucketTotal} in buckets`,
    );
  }

  return { days: buckets, total: rowTotal };
};
