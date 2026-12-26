import { db } from "../db";
import { gamesTable } from "../db/schema/games";
import { gameDetailsTable } from "../db/schema/game-details";
import { gamePlayersTable } from "../db/schema/game-players";
import { builtInBotsTable } from "../db/schema/built-in-bots";
import { userAuthTable, usersTable } from "../db/schema/users";
import { accountDeletionsTable } from "../db/schema/account-deletions";
import { DELETED_PLAYER_NAME } from "../deleted-logins";
import { eq, inArray } from "drizzle-orm";
import { storedPuzzleColumns } from "../db/replay-assembly";
import {
  buildOutcomeRank,
  buildStoredGameClocks,
  normalizeAppearance,
} from "./stored-rows";
import { moveToStandardNotation } from "../../shared/domain/standard-notation";
import type { GameSession, SessionPlayer } from "./store";
import {
  endedBeforeBothPlayersMoved,
  isCountedResult,
} from "../../shared/domain/game-utils";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface SeatOwner {
  userId: number | null;
  anonymousId: string | null;
  displayName: string;
}

const DELETED_OWNER: SeatOwner = {
  userId: null,
  anonymousId: null,
  displayName: DELETED_PLAYER_NAME,
};

/**
 * Whose seats these are, as they are stored. Must be the first thing that the
 * transaction does.
 *
 * The lock keeps an account until the game is saved. Without it, an account that
 * goes in between would break the insert, and the OPPONENT would lose the game
 * from their history. So while the account is there, its seat is stored as it is,
 * also when its deletion is ordered: the deletion waits for this and then cleans
 * the seat, and it needs the browser id from it.
 *
 * The deletions are read in a second statement, so that one that this waited for
 * is seen.
 */
const resolveSeatOwners = async (
  tx: Transaction,
  players: SessionPlayer[],
): Promise<SeatOwner[]> => {
  const logins = players.flatMap(({ authUserId }) => authUserId ?? []);
  const accounts = new Map<string, number>();
  if (logins.length > 0) {
    const locked = await tx
      .select({ userId: usersTable.userId, login: userAuthTable.authUserId })
      .from(usersTable)
      .innerJoin(userAuthTable, eq(userAuthTable.userId, usersTable.userId))
      .where(inArray(userAuthTable.authUserId, logins))
      .orderBy(usersTable.userId)
      .for("key share", { of: usersTable });
    for (const { userId, login } of locked) accounts.set(login, userId);
  }
  const gone = logins.filter((login) => !accounts.has(login));
  const deleted = new Set(
    gone.length === 0
      ? []
      : (
          await tx
            .select({ login: accountDeletionsTable.authUserId })
            .from(accountDeletionsTable)
            .where(inArray(accountDeletionsTable.authUserId, gone))
        ).map(({ login }) => login),
  );
  return players.map((player) => {
    const login = player.authUserId;
    if (login && deleted.has(login)) return DELETED_OWNER;
    return {
      userId: (login ? accounts.get(login) : undefined) ?? null,
      anonymousId: anonymousIdFor(player),
      displayName: player.displayName,
    };
  });
};

const buildPlayerConfigType = (
  session: GameSession,
  player: SessionPlayer,
): string => {
  if (player.configType === "bot") {
    return "bot";
  }
  if (player.role === "host") {
    return "you";
  }
  return session.matchType === "friend" ? "friend" : "matched user";
};

/**
 * Returns the bot's composite ID (clientId:botId) for storage.
 * The composite ID uniquely identifies a bot across different clients.
 */
const getBotId = (compositeId: string | undefined): string | null => {
  return compositeId ?? null;
};

/**
 * The anonymous id to store for a seat: the human's, or NULL for a bot.
 *
 * Keyed on the seat's CONFIG TYPE, the same thing `buildPlayerConfigType` uses,
 * and deliberately NOT on `userId` being NULL - guests are humans, and keying
 * on the absence of an account would silently exclude the very players this
 * column exists to count. Bot seats are forced to NULL rather than trusted,
 * because a bot has no browser and any id on one would be a bug leaking a
 * human's id onto the wrong row.
 */
const anonymousIdFor = (player: SessionPlayer): string | null =>
  player.configType === "bot" ? null : (player.anonymousId ?? null);

const normalizeRating = (rating: number | undefined): number | null => {
  if (rating == null) {
    return null;
  }
  return Math.round(rating);
};

export const persistCompletedGame = async (
  session: GameSession,
  /**
   * Set only when the server resigned a bot, naming which failure did it.
   * Callers that are not that path leave it undefined and store NULL.
   */
  botResignCause?: string,
): Promise<void> => {
  const state = session.gameState;
  if (state.status !== "finished") {
    return;
  }
  // A GAME THAT ENDS BELOW THE THRESHOLD LEAVES NO ROW, AND THAT IS INTENDED.
  //
  // Nil ruled it on 2026-08-16 (board 733c18e6): an abandoned lobby SHOULD
  // vanish. So such a game never reaches Past Games and contributes nothing to
  // a series score, and the auto-abort bands added by 6803c5e1 and 62b736ca
  // end exactly these games. Nothing here is a bug to be fixed later.
  //
  // What that costs, and where the cost is paid. Vanishing is only safe while
  // NOTHING ELSE records the game either - a rating moving with no row to
  // explain it is the one outcome nobody can audit. Two gates enforce that, and
  // they must be read as a pair:
  //   here                      - skip below the threshold, or on an uncounted result
  //   processRatingUpdate (store.ts) - the SAME two questions
  // They were not always the same. The rating gate asked only about the result,
  // which agrees with this one for resign, timeout and draw (they share one
  // `isAbort` in game-state.ts) but NOT for the win conditions inside
  // `applyMove`, which return a counted result at any move count - a capture or
  // a survival limit on ply 1. Measured 2026-08-16: such a game was dropped
  // here and rated there. Board 733c18e6 closed that; keep the two in step.
  if (endedBeforeBothPlayersMoved(state.moveCount)) {
    return;
  }
  if (!isCountedResult(state.result)) {
    return;
  }
  const startedAt = session.startedAt;
  if (startedAt == null) {
    return;
  }

  const result = state.result;
  const outcomeReason = result?.reason ?? "draw-agreement";
  const winner = result?.winner;

  const moveNotations = state.history.map((entry) =>
    moveToStandardNotation(entry.move, session.config.boardHeight),
  );
  const clocks = buildStoredGameClocks(session.id, state);

  await db.transaction(async (tx) => {
    const { host, joiner } = session.players;
    const [hostOwner, joinerOwner] = await resolveSeatOwners(tx, [
      host,
      joiner,
    ]);
    const [insertedGame] = await tx
      .insert(gamesTable)
      .values({
        gameId: session.id,
        variant: session.config.variant,
        timeControl: session.config.timeControl.preset ?? "custom",
        rated: session.config.rated,
        matchType: session.matchType,
        boardWidth: session.config.boardWidth,
        boardHeight: session.config.boardHeight,
        startedAt: new Date(startedAt),
        movesCount: state.moveCount,
        // Which puzzle this game was launched as: a saved puzzle (S-ID,
        // server-verified completion tracking) or a game position (a daily
        // video's puzzle). Undefined for every ordinary game.
        ...storedPuzzleColumns(session.puzzle),
        // Which match this game belongs to and where in it. Both come straight
        // off the session, which has tracked them all along without ever
        // writing them down. Always written together - the table rejects one
        // without the other, since a half-written pair would be indistinguish-
        // able from a pre-tracking row.
        seriesId: session.seriesId,
        rematchNumber: session.rematchNumber,
      })
      .onConflictDoNothing()
      .returning({ gameId: gamesTable.gameId });

    if (!insertedGame) {
      return;
    }

    const configParameters = {
      timeControl: session.config.timeControl,
      randomStart: session.config.randomStart,
      initialState: state.getInitialState(), // Contains all variant-specific config
    };

    await tx.insert(gameDetailsTable).values({
      gameId: session.id,
      configParameters,
      moves: moveNotations,
      clocks,
      botResignCause: botResignCause ?? null,
      resignCause: state.result?.resignCause ?? null,
    });

    // game_players.bot_id has a foreign key onto built_in_bots, but the row a
    // bot gets there is written FIRE-AND-FORGET at client attach
    // (custom-bot-store's persistBotsToDatabase). A game that ends fast enough
    // beats that write and this transaction dies on the constraint - observed
    // on a slow CI runner 2026-08-16 (run 31920740927, an engine-refusal game
    // that lasted under a second). So the seat's stub row is guaranteed here,
    // in the same transaction; whichever write lands second converges the
    // metadata, because registration upserts with DO UPDATE and this one backs
    // off with DO NOTHING.
    const botSeatStubs = [session.players.host, session.players.joiner].flatMap(
      (player) =>
        player.botCompositeId
          ? [
              {
                botId: player.botCompositeId,
                displayName: player.displayName,
                isOfficial: false,
              },
            ]
          : [],
    );
    if (botSeatStubs.length > 0) {
      await tx
        .insert(builtInBotsTable)
        .values(botSeatStubs)
        .onConflictDoNothing();
    }

    await tx.insert(gamePlayersTable).values([
      {
        gameId: session.id,
        playerOrder: session.players.host.playerId,
        playerRole: session.players.host.role,
        playerConfigType: buildPlayerConfigType(session, session.players.host),
        ...hostOwner,
        botId: getBotId(session.players.host.botCompositeId),
        ratingAtStart: normalizeRating(session.players.host.ratingAtStart),
        ...normalizeAppearance(session.players.host.appearance),
        outcomeRank: buildOutcomeRank(winner, session.players.host.playerId),
        outcomeReason,
      },
      {
        gameId: session.id,
        playerOrder: session.players.joiner.playerId,
        playerRole: session.players.joiner.role,
        playerConfigType: buildPlayerConfigType(
          session,
          session.players.joiner,
        ),
        ...joinerOwner,
        botId: getBotId(session.players.joiner.botCompositeId),
        ratingAtStart: normalizeRating(session.players.joiner.ratingAtStart),
        ...normalizeAppearance(session.players.joiner.appearance),
        outcomeRank: buildOutcomeRank(winner, session.players.joiner.playerId),
        outcomeReason,
      },
    ]);
  });
};
