import { Hono } from "hono";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { zValidator } from "@hono/zod-validator";

import { db } from "../db";
import { savedPuzzlesTable } from "../db/schema/saved-puzzles";
import { getUserMiddleware, getOptionalUserMiddleware } from "../who-is";
import { getUserIdFromKinde } from "../db/user-helpers";
import {
  hasVerifiedSavedPuzzleSolve,
  readPuzzleProgress,
  recordScriptedCompletion,
  readGuestPuzzleProgress,
} from "../games/puzzle-progress";
import {
  clearVote,
  readVoteState,
  readVoteStates,
  setVote,
} from "../games/puzzle-votes";
import {
  mapSavedPuzzleRows,
  guestProgressRequestSchema,
  puzzleVoteRequestSchema,
  scriptedCompletionRequestSchema,
  type GamePositionPuzzle,
} from "../../shared/contracts/puzzles";
import { getStoredGame } from "../db/game-queries";
import {
  GamePositionUnavailable,
  recordSeatLooks,
  resolveGamePositionLaunch,
} from "../../shared/domain/game-position-puzzle";
import {
  createAnonymousWriteLimiter,
  clientNetworkKey,
} from "./anonymous-write-limiter";

/**
 * Saved puzzles (S-G1): read-only listing of the named persisted puzzles.
 *
 * DB JSONB is untrusted: every row is validated through the shared contract
 * before it is returned; a corrupted enabled row fails the request closed
 * (500) rather than reaching a client's launch flow.
 *
 * This replaces the legacy tutorial-era CRUD route (unauthenticated
 * POST/DELETE on the old `puzzles` table) — that surface is intentionally
 * gone. Seeding/curation happen server-side (scripts/seed-puzzles.ts), not
 * over HTTP.
 *
 * Completion tracking (S-G3) lives here too, in two halves that deliberately
 * do NOT share a trust model — see `/progress` and `/scripted-completions`.
 */

/**
 * Anonymous asserted completions are telemetry, so the cap is generous enough
 * never to trouble a real player (only the ten authored puzzles can be
 * completed this way) while bounding abuse of an open write.
 */
const anonymousCompletionLimiter = createAnonymousWriteLimiter({
  limit: 30,
  windowMs: 60 * 60 * 1000,
  maxKeys: 10_000,
});

/** For the database's sake; a whole school behind one address stays below it. */
const guestProgressLimiter = createAnonymousWriteLimiter({
  limit: 600,
  windowMs: 60 * 60 * 1000,
  maxKeys: 10_000,
});

/**
 * Resolves the target of a vote. Only an ENABLED puzzle may be voted on,
 * matching launch semantics: a retired puzzle is not something a player can
 * be looking at. Existing votes on a retired puzzle stay in the table and
 * come back if it is re-enabled.
 */
const findVotablePuzzle = async (puzzleId: string) => {
  const rows = await db
    .select({ id: savedPuzzlesTable.id })
    .from(savedPuzzlesTable)
    .where(
      and(
        eq(savedPuzzlesTable.id, puzzleId),
        eq(savedPuzzlesTable.enabled, true),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
};

/**
 * Resolves the target of a client-asserted completion: an enabled puzzle that
 * HAS an authored line. Only those can be finished without a game to check —
 * every other puzzle is played against a bot, and its completion is read from
 * the game record instead. Asking the table rather than a hardcoded set is
 * what keeps this open write from inserting arbitrary rows.
 */
const findScriptedPuzzle = async (puzzleId: string) => {
  const rows = await db
    .select({ id: savedPuzzlesTable.id })
    .from(savedPuzzlesTable)
    .where(
      and(
        eq(savedPuzzlesTable.id, puzzleId),
        eq(savedPuzzlesTable.enabled, true),
        isNotNull(savedPuzzlesTable.legacyScriptedId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
};

export const puzzlesRoute = new Hono()
  /**
   * The listing stays PUBLIC. Optional auth adds the caller's own votes when
   * there is a caller; it must never turn this into an authenticated
   * endpoint, because anonymous visitors browse the puzzle list.
   */
  .get("/", getOptionalUserMiddleware, async (c) => {
    try {
      const user = c.get("user");
      const userId = user ? await getUserIdFromKinde(c) : undefined;
      const [rows, voteStates] = await Promise.all([
        db
          .select()
          .from(savedPuzzlesTable)
          .where(eq(savedPuzzlesTable.enabled, true))
          .orderBy(asc(savedPuzzlesTable.sortIndex)),
        readVoteStates(userId),
      ]);
      const puzzles = mapSavedPuzzleRows(rows, voteStates);
      return c.json({ puzzles });
    } catch (error) {
      console.error("[puzzles] failed to list saved puzzles", { error });
      return c.json({ error: "Failed to load puzzles" }, 500);
    }
  })

  /**
   * A stored game's position as a puzzle (task a03b8f5c): what a launch of
   * {fromGame: {gameId, ply}} would open on, for the page that offers it.
   * Public, like the game's replay; reads only.
   */
  .get("/game/:gameId/:ply", async (c) => {
    const gameId = c.req.param("gameId");
    const plyParam = c.req.param("ply");
    if (!/^[0-9]{1,4}$/.test(plyParam)) {
      return c.json({ error: "Game not found" }, 404);
    }
    const ply = Number(plyParam);
    const stored = await getStoredGame(gameId);
    if (!stored) {
      return c.json({ error: "Game not found" }, 404);
    }
    try {
      const body: GamePositionPuzzle = {
        gameId,
        ply,
        launch: resolveGamePositionLaunch(stored.game, ply),
        looks: recordSeatLooks(stored.seats),
      };
      return c.json(body);
    } catch (error) {
      if (!(error instanceof GamePositionUnavailable)) throw error;
      return c.json(
        { error: "This position cannot be played as a puzzle" },
        409,
      );
    }
  })

  /**
   * Which puzzles the logged-in caller has solved. The rule itself lives in
   * `server/games/puzzle-progress.ts`, which is where its reasoning — and its
   * database test — belong.
   *
   * Anonymous callers get 401 rather than empty arrays, so "no identity" is
   * never confused with "authenticated, nothing solved".
   */
  .get("/progress", getUserMiddleware, async (c) => {
    try {
      const userId = await getUserIdFromKinde(c);
      return c.json(await readPuzzleProgress(userId));
    } catch (error) {
      console.error("[puzzles] failed to read progress", { error });
      return c.json({ error: "Failed to load progress" }, 500);
    }
  })

  /**
   * The wins of a guest, for the browser that names its id. Whoever has the id
   * can read them, so it comes in the body and is never logged or sent back
   * (see /me/guest-games). An unknown id gets an empty list like a new one.
   */
  .post(
    "/guest-progress",
    zValidator("json", guestProgressRequestSchema),
    async (c) => {
      if (!guestProgressLimiter.tryConsume(clientNetworkKey(c.req.raw.headers)))
        return c.json({ error: "Too many requests" }, 429);
      c.header("Cache-Control", "no-store");
      try {
        const { anonymousId } = c.req.valid("json");
        return c.json(await readGuestPuzzleProgress(anonymousId));
      } catch (error) {
        // Not the error itself: a failed query names its parameters, so the id.
        const { cause } = error as Error;
        console.error("[puzzles] failed to read a guest's progress", {
          cause: cause instanceof Error ? cause.message : undefined,
        });
        return c.json({ error: "Failed to load progress" }, 500);
      }
    },
  )

  /**
   * Record a completion asserted by the client. Asserted by nature — a
   * puzzle played against its authored line is a guided walkthrough with no
   * game to verify — and the id is validated against the puzzles that HAVE
   * such a line, so this open path cannot write arbitrary rows.
   *
   * Anonymous writes are accepted because Nil wants usage data, and are rate
   * limited per client IP. They are best-effort telemetry, not unique-user
   * statistics, and they buy nothing: a vote needs a win the server watched.
   * Authenticated writes are idempotent (one row per user and puzzle) and do
   * not share the anonymous cap.
   */
  .post(
    "/scripted-completions",
    getOptionalUserMiddleware,
    zValidator("json", scriptedCompletionRequestSchema),
    async (c) => {
      const { puzzleId } = c.req.valid("json");
      if (!(await findScriptedPuzzle(puzzleId))) {
        return c.json({ error: "Unknown puzzle" }, 400);
      }

      const user = c.get("user");
      try {
        if (!user) {
          // The client network: one IPv6 host holds a whole /64 (131c9a60).
          const key = clientNetworkKey(c.req.raw.headers);
          if (!anonymousCompletionLimiter.tryConsume(key)) {
            return c.json({ error: "Too many requests" }, 429);
          }
          await recordScriptedCompletion({ userId: null, puzzleId });
          return c.json({ success: true });
        }

        const userId = await getUserIdFromKinde(c);
        await recordScriptedCompletion({ userId, puzzleId });
        return c.json({ success: true });
      } catch (error) {
        console.error("[puzzles] failed to record scripted completion", {
          error,
          puzzleId,
        });
        return c.json({ error: "Failed to save progress" }, 500);
      }
    },
  )

  /**
   * One puzzle's vote state for the caller (S-G4). The game page reads this
   * so a vote survives a refresh or a direct revisit, rather than depending
   * on the listing having been fetched or on navigation state.
   */
  .get("/:id/vote", getUserMiddleware, async (c) => {
    const puzzleId = c.req.param("id");
    try {
      if (!(await findVotablePuzzle(puzzleId))) {
        return c.json({ error: "Unknown puzzle" }, 404);
      }
      const userId = await getUserIdFromKinde(c);
      return c.json(await readVoteState(puzzleId, userId));
    } catch (error) {
      console.error("[puzzles] failed to read vote", { error, puzzleId });
      return c.json({ error: "Failed to load vote" }, 500);
    }
  })

  /**
   * Cast, change, or withdraw a vote. A vote is EARNED: the caller must have
   * decisively beaten this puzzle, which is checked with the same query that
   * answers "have I solved it" — see
   * `hasVerifiedSavedPuzzleSolve` in `server/games/puzzle-progress.ts` —
   * which reads decisive GAMES, so a client-asserted completion can never buy
   * a vote. Voting never retires anything; the counts are for Nil to read.
   *
   * Returns the updated state, so the game page and the puzzle card can
   * refresh from one round trip.
   */
  .post(
    "/:id/vote",
    getUserMiddleware,
    zValidator("json", puzzleVoteRequestSchema),
    async (c) => {
      const puzzleId = c.req.param("id");
      const { value } = c.req.valid("json");
      try {
        if (!(await findVotablePuzzle(puzzleId))) {
          return c.json({ error: "Unknown puzzle" }, 404);
        }

        const userId = await getUserIdFromKinde(c);
        if (!(await hasVerifiedSavedPuzzleSolve(userId, puzzleId))) {
          return c.json({ error: "Beat the puzzle first" }, 403);
        }

        if (value === null) {
          await clearVote({ userId, puzzleId });
        } else {
          await setVote({ userId, puzzleId, value });
        }
        return c.json(await readVoteState(puzzleId, userId));
      } catch (error) {
        console.error("[puzzles] failed to record vote", { error, puzzleId });
        return c.json({ error: "Failed to save vote" }, 500);
      }
    },
  );
