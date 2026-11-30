import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "./index";
import { gamePlayersTable } from "./schema/game-players";
import { NEW_ACCOUNT_LINK_WINDOW_MS } from "../../shared/contracts/user";

export interface GuestGamesLinkResult {
  /** Seats newly linked to the account. */
  linked: number;
  outcome: "linked" | "account-not-new" | "already-linked";
}

/**
 * Links every guest seat this browser played (its anonymous id, no account)
 * to the account `userId`, when the account is new and has taken no guest
 * seat yet (task B; Nil, 2026-11-22, ask 80141178).
 *
 * "New" is the account row's age by the database clock, not anything the
 * browser says, so a log-in to an existing account links nothing whichever
 * links the player clicked. "Taken no guest seat yet" is a seat of this
 * account in a game that started before the account existed: only this link
 * makes such a seat, so a second call links nothing, from any browser. The
 * account row is locked before the check and held until the write commits,
 * so of two calls at once the second sees the first one's seats.
 *
 * Only `user_id` changes. The stored names, results and ratings stay as they
 * were played: a guest game was unrated, and no rating reads game_players.
 * A seat that already has an account is never moved.
 */
export const linkGuestGamesToNewAccount = async (
  userId: number,
  anonymousId: string,
): Promise<GuestGamesLinkResult> =>
  db.transaction(async (tx) => {
    // Two statements on purpose. In READ COMMITTED one statement reads one
    // snapshot, taken when it starts: a single SELECT ... FOR UPDATE that
    // waited for another call's link would still compute its EXISTS from
    // before that link committed. Locking first makes the check below take
    // its snapshot after the lock, so it sees the other call's seats.
    await tx.execute(
      sql`SELECT 1 FROM users WHERE user_id = ${userId} FOR UPDATE`,
    );
    const [account] = await tx.execute<{
      is_new: boolean;
      has_guest_seat: boolean;
    }>(sql`
      SELECT
        u.created_at > now() - make_interval(secs => ${NEW_ACCOUNT_LINK_WINDOW_MS / 1000})
          AS is_new,
        EXISTS (
          SELECT 1
          FROM game_players gp
          JOIN games g ON g.game_id = gp.game_id
          WHERE gp.user_id = u.user_id AND g.started_at < u.created_at
        ) AS has_guest_seat
      FROM users u
      WHERE u.user_id = ${userId}`);

    if (!account?.is_new) return { linked: 0, outcome: "account-not-new" };
    if (account.has_guest_seat) return { linked: 0, outcome: "already-linked" };

    const linked = await tx
      .update(gamePlayersTable)
      .set({ userId })
      .where(
        and(
          eq(gamePlayersTable.anonymousId, anonymousId),
          isNull(gamePlayersTable.userId),
        ),
      )
      .returning({ gameId: gamePlayersTable.gameId });
    return { linked: linked.length, outcome: "linked" };
  });
