import {
  savedPuzzlesResponseSchema,
  puzzleProgressResponseSchema,
  puzzleVoteStateSchema,
  type SavedPuzzle,
  type SavedPuzzlesResponse,
  type PuzzleProgressResponse,
  type PuzzleVoteState,
  type GamePositionPuzzle,
} from "../../../shared/contracts/puzzles";
import { getAnonymousId, knownAnonymousId } from "./anonymous-id";
import { hc, type ClientResponse } from "hono/client";
import { z } from "zod";
import { type ApiRoutes } from "@server/app";
import { queryOptions } from "@tanstack/react-query";
import { rulesVariantFor } from "../../../shared/domain/game-types";
import type {
  RulesVariant,
  GameSnapshot,
  GameConfiguration,
  PlayerAppearance,
  PuzzleRef,
  TimeControlPreset,
  TimeControlConfig,
  Variant,
  CustomSetupClassicInitialState,
  CustomSetupStandardInitialState,
  MatchType,
} from "../../../shared/domain/game-types";
import { timeControlConfigFromPreset } from "../../../shared/domain/game-utils";
import type {
  GameCreateResponse,
  GameSessionDetails,
  JoinGameResponse,
  LobbyGame,
  MatchmakingGamesResponse,
  ReadyGameResponse,
  ResolveGameAccessResponse,
  CreateBotGameResponse,
  GameShowcaseResponse,
} from "../../../shared/contracts/games";
import type {
  BotPlacement,
  ListBotsResponse,
  ListRecommendedBotsResponse,
} from "../../../shared/contracts/custom-bot-protocol";
import type { BotGameSetup } from "@/lib/bot-offers";
import { refetchPuzzleBot } from "@/lib/bots-availability";
import type {
  SettingsResponse,
  SuccessResponse,
  UpdateDisplayNameResponse,
  VariantParameters,
} from "../../../shared/contracts/settings";
import type { MeResponse } from "../../../shared/contracts/user";
import {
  deleteAccountResponseSchema,
  type DeleteAccountResponse,
} from "../../../shared/contracts/account";

import { apiErrorFrom } from "@/lib/api-error";
import { browserSendEvent } from "@/lib/analytics";
import { browserStorage } from "@/lib/browser-storage";
import { PUZZLE_START_EVENT, puzzleParams } from "@/lib/puzzle-events";
import { fetchWithBuildCheck } from "@/lib/app-update";
import { appBuild, siteOrigin } from "@/lib/site-origin";
import { APP_BUILD_HEADER } from "../../../shared/contracts/app-build";

const build = appBuild();
const client = hc<ApiRoutes>(
  siteOrigin() || "/",
  // The site has no build id, and its requests stay as they are.
  build
    ? { headers: { [APP_BUILD_HEADER]: build }, fetch: fetchWithBuildCheck }
    : undefined,
);

export const api = client.api;

// Helper that ensures that API errors still throw exceptions, which React Query
// and other consumers expect.
async function handleResponse<T>(
  request: Promise<ClientResponse<unknown>>,
): Promise<T> {
  const res = await request;
  if (!res.ok) {
    const data: unknown = await res.json().catch(() => null);
    throw apiErrorFrom(data, res.status, res.statusText);
  }
  return res.json() as Promise<T>;
}

const assertNonSurvivalVariant = (variant: Variant): RulesVariant =>
  rulesVariantFor(variant);

export const userQueryOptions = queryOptions({
  queryKey: ["get-current-user"],
  queryFn: getCurrentUser,
  staleTime: Infinity,
});

export async function getCurrentUser() {
  const data = await handleResponse<MeResponse>(api.me.$get());
  return data;
}

/**
 * Only a clear answer of our own server says what happened. A lost connection
 * and an error page of the web server can both come after the deletion. So can a
 * 401: the first try worked, its answer got lost, and this is the second try.
 */
export const deleteAccount = async (): Promise<DeleteAccountResponse> => {
  const response = await api.account.delete.$post().catch(() => null);
  const body: unknown = await response?.json().catch(() => null);
  const answer = deleteAccountResponseSchema.safeParse(body);
  if (answer.success) return answer.data;
  const refusal = z.object({ error: z.string() }).safeParse(body);
  throw new Error(
    refusal.success && response?.status !== 401
      ? refusal.data.error
      : "We cannot tell if your account is deleted. Reload the page to see.",
  );
};

// Shared query key constant to prevent coupling issues
export const SETTINGS_QUERY_KEY = ["settings"] as const;

export const settingsQueryOptions = queryOptions({
  queryKey: SETTINGS_QUERY_KEY,
  queryFn: async (): Promise<SettingsResponse> => {
    return handleResponse<SettingsResponse>(api.settings.$get());
  },
  staleTime: 5 * 60 * 1000,
  gcTime: 10 * 60 * 1000,
  enabled: false,
});

// Settings mutation functions
export const settingsMutations = {
  updateBoardTheme: (boardTheme: string) =>
    handleResponse<SuccessResponse>(
      api.settings["board-theme"].$put({ json: { boardTheme } }),
    ),

  updatePawnColor: (pawnColor: string) =>
    handleResponse<SuccessResponse>(
      api.settings["pawn-color"].$put({ json: { pawnColor } }),
    ),

  updateTimeControl: (
    timeControl: "bullet" | "blitz" | "rapid" | "classical",
  ) =>
    handleResponse<SuccessResponse>(
      api.settings["time-control"].$put({ json: { timeControl } }),
    ),

  updateRatedStatus: (rated: boolean) =>
    handleResponse<SuccessResponse>(
      api.settings["rated-status"].$put({ json: { rated } }),
    ),

  updateDefaultVariant: (variant: Variant) =>
    handleResponse<SuccessResponse>(
      api.settings["default-variant"].$put({
        json: { variant: assertNonSurvivalVariant(variant) },
      }),
    ),

  updateVariantParameters: (variant: Variant, parameters: VariantParameters) =>
    handleResponse<SuccessResponse>(
      api.settings["variant-parameters"].$put({
        json: {
          variant: assertNonSurvivalVariant(variant),
          parameters: {
            boardWidth: parameters.boardWidth,
            boardHeight: parameters.boardHeight,
            randomStart: parameters.randomStart,
          },
        },
      }),
    ),

  updateDisplayName: (displayName: string) =>
    handleResponse<UpdateDisplayNameResponse>(
      api.settings["display-name"].$put({ json: { displayName } }),
    ),
};

/**
 * Creates a backend game session (friend or matchmaking).
 *
 * The server randomly determines whether the host will be Player 1 (who starts first)
 * or Player 2. This ensures fair assignment of the first-move advantage.
 * See game-types.ts for terminology: Player A/B (roles) vs Player 1/2 (game logic).
 */
export const createGameSession = async (args: {
  config: GameConfiguration;
  matchType: MatchType;
  hostAppearance?: PlayerAppearance;
}): Promise<GameCreateResponse> => {
  // Normalize timeControl: handle legacy localStorage format where it was just a string
  let timeControl: TimeControlConfig;
  const rawTimeControl = args.config.timeControl as unknown;
  if (typeof rawTimeControl === "string") {
    // Legacy format: just a preset string like "rapid"
    timeControl = timeControlConfigFromPreset(
      rawTimeControl as TimeControlPreset,
    );
  } else {
    timeControl = args.config.timeControl;
  }
  const variant = assertNonSurvivalVariant(args.config.variant);

  return handleResponse<GameCreateResponse>(
    // We can hover over api.games.$post or response objects in the frontend to
    // see the exact types inferred from the server's Zod schemas.
    api.games.$post({
      json: {
        config: {
          timeControl,
          rated: args.config.rated,
          variant,
          randomStart: args.config.randomStart,
          boardWidth: args.config.boardWidth,
          boardHeight: args.config.boardHeight,
        },
        matchType: args.matchType,
        hostAppearance: args.hostAppearance,
        anonymousId: getAnonymousId(),
        // Let server randomly decide who is Player 1
      },
    }),
  );
};

export const fetchGameSession = async (args: {
  gameId: string;
  token: string;
}): Promise<GameSessionDetails> => {
  const access = await resolveGameAccess({
    gameId: args.gameId,
    token: args.token,
  });
  if (access.kind !== "player") {
    throw new Error("Unable to resolve player access for this token.");
  }
  return {
    snapshot: access.matchStatus,
    role: access.seat.role,
    playerId: access.seat.playerId,
    token: access.seat.token,
    socketToken: access.seat.socketToken,
    shareUrl: access.shareUrl,
  };
};

export const resolveGameAccess = async (args: {
  gameId: string;
  token?: string;
}): Promise<ResolveGameAccessResponse> => {
  const query = args.token ? { token: args.token } : {};
  return handleResponse<ResolveGameAccessResponse>(
    api.games[":id"].$get({
      param: { id: args.gameId },
      query,
    }),
  );
};

export type JoinGameSessionResult =
  | (GameSessionDetails & {
      kind: "player";
    })
  | {
      kind: "spectator";
      snapshot: GameSnapshot;
      shareUrl: string;
    };

export const joinGameSession = async (args: {
  gameId: string;
  appearance?: PlayerAppearance;
}): Promise<JoinGameSessionResult> => {
  const data = await handleResponse<JoinGameResponse>(
    api.games[":id"].join.$post({
      param: { id: args.gameId },
      json: {
        appearance: args.appearance,
        anonymousId: getAnonymousId(),
      },
    }),
  );

  if (data.role === "spectator") {
    return {
      kind: "spectator",
      snapshot: data.snapshot,
      shareUrl: data.shareUrl,
    };
  }

  return {
    kind: "player",
    snapshot: data.snapshot,
    role: data.seat,
    playerId: data.playerId,
    token: data.token,
    socketToken: data.socketToken,
    shareUrl: data.shareUrl,
  };
};

export const abortGameSession = async (args: {
  gameId: string;
  token: string;
}): Promise<ReadyGameResponse> => {
  return handleResponse<ReadyGameResponse>(
    api.games[":id"].abort.$post({
      param: { id: args.gameId },
      json: { token: args.token },
    }),
  );
};

// Fetch list of available matchmaking games
export const fetchMatchmakingGames = async (): Promise<LobbyGame[]> => {
  const data = await handleResponse<MatchmakingGamesResponse>(
    api.games.matchmaking.$get(),
  );
  return data.games;
};

export const fetchShowcaseGames = async (
  count: number,
): Promise<GameShowcaseResponse> => {
  return handleResponse<GameShowcaseResponse>(
    api.games.showcase.$get({ query: { count: String(count) } }),
  );
};

/**
 * A stored game's position as a puzzle (task a03b8f5c): what its launch opens
 * on. 404: no such game; 409: the position is not a puzzle.
 */
export const fetchGamePositionPuzzle = async (
  gameId: string,
  ply: number,
): Promise<GamePositionPuzzle> =>
  handleResponse<GamePositionPuzzle>(
    api.puzzles.game[":gameId"][":ply"].$get({
      param: { gameId, ply: String(ply) },
    }),
  );

/** V3: Bot listing - no timeControl (bot games are untimed) */
/** Shared so a vote can invalidate the listing its counts appear in. */
export const SAVED_PUZZLES_QUERY_KEY = ["saved-puzzles"] as const;

/** Shared so the game page and the puzzle card read the same cache entry. */
export const puzzleVoteQueryKey = (puzzleId: string) =>
  ["puzzle-vote", puzzleId] as const;

/**
 * Saved puzzles list. The response is parsed against the shared contract —
 * a malformed payload throws rather than reaching a launch flow.
 *
 * Public: it answers for anonymous visitors, who simply get `myVote: null`
 * on every puzzle.
 */
export const fetchSavedPuzzles = async (): Promise<SavedPuzzlesResponse> => {
  const raw = await handleResponse<unknown>(api.puzzles.$get());
  return savedPuzzlesResponseSchema.parse(raw);
};

/**
 * How long the puzzles page's queries stay fresh.
 *
 * Query options live here, shared, so the route loader that warms one and the
 * component that reads it address the SAME cache entry — a loader keyed
 * differently from its component is a silent no-op, and the request simply
 * happens twice.
 *
 * The staleTime is what stops the loader's work being thrown away: with the
 * default of 0, data arrives from the loader already stale and the component
 * refetches the instant it mounts, so every visit costs two requests for one
 * answer. Half a minute is short enough that a bot going offline becomes
 * eligible to be noticed on a visit after at most 30 seconds — a revisit
 * inside the window deliberately serves cache — and invalidation still
 * overrides it, so casting a vote refreshes the counts immediately.
 */
const PUZZLE_LIST_STALE_MS = 30_000;

export const savedPuzzlesQueryOptions = {
  queryKey: SAVED_PUZZLES_QUERY_KEY,
  queryFn: fetchSavedPuzzles,
  staleTime: PUZZLE_LIST_STALE_MS,
} as const;

/**
 * Which bots can play ONE puzzle, asked with that puzzle's real variant and
 * board size.
 *
 * This used to be a single hardcoded question — authored Standard at 6x6 —
 * which was true only while every puzzle was a generated 6x6 standard
 * position. The handcrafted set is `authored Classic` on boards from 4x4
 * to 9x6, so a fixed query would have reported the wrong availability for
 * every one of them: either offering a bot that cannot play the position, or
 * hiding one that can.
 *
 * Keyed by the triple, so puzzles sharing a shape share one cached answer
 * (the generated set is one query for all of them).
 */
export const puzzleBotsQueryOptionsFor = (args: {
  variant: Variant;
  boardWidth: number;
  boardHeight: number;
}) => ({
  queryKey: [
    "bots",
    "puzzle",
    args.variant,
    args.boardWidth,
    args.boardHeight,
  ] as const,
  queryFn: () =>
    fetchBots({ ...args, randomStart: false, placement: "puzzle" }),
  staleTime: PUZZLE_LIST_STALE_MS,
  refetchInterval: refetchPuzzleBot,
});

/**
 * One puzzle's vote state for the logged-in caller. Requires authentication,
 * so callers must gate this on a settled, authenticated user. The game page
 * uses it to recover a vote after a refresh without fetching the listing.
 */
export const fetchPuzzleVote = async (
  puzzleId: string,
): Promise<PuzzleVoteState> => {
  const raw = await handleResponse<unknown>(
    api.puzzles[":id"].vote.$get({ param: { id: puzzleId } }),
  );
  return puzzleVoteStateSchema.parse(raw);
};

/** Cast (1), flip (-1), or withdraw (null) a vote; returns the new state. */
export const submitPuzzleVote = async (args: {
  puzzleId: string;
  value: 1 | -1 | null;
}): Promise<PuzzleVoteState> => {
  const raw = await handleResponse<unknown>(
    api.puzzles[":id"].vote.$post({
      param: { id: args.puzzleId },
      json: { value: args.value },
    }),
  );
  return puzzleVoteStateSchema.parse(raw);
};

/** Shared so the game page can invalidate what the puzzles page reads. */
export const PUZZLE_PROGRESS_QUERY_KEY = ["puzzle-progress"] as const;

/**
 * Which puzzles the logged-in user has solved. Requires authentication: the
 * endpoint answers 401 for anonymous callers, so callers must gate the query
 * on a settled, authenticated user rather than firing it while browsing
 * logged out.
 */
export const fetchPuzzleProgress =
  async (): Promise<PuzzleProgressResponse> => {
    const raw = await handleResponse<unknown>(api.puzzles.progress.$get());
    return puzzleProgressResponseSchema.parse(raw);
  };

/** The same for a guest: what this browser has won. */
export const fetchGuestPuzzleProgress =
  async (): Promise<PuzzleProgressResponse> => {
    const anonymousId = knownAnonymousId();
    // Nobody has played in this browser yet.
    if (!anonymousId)
      return {
        verifiedSolvedSavedPuzzleIds: [],
        assertedCompletedSavedPuzzleIds: [],
        completedCampaignLevelIds: [],
      };
    const raw = await handleResponse<unknown>(
      api.puzzles["guest-progress"].$post({ json: { anonymousId } }),
    );
    return puzzleProgressResponseSchema.parse(raw);
  };

/** Report a scripted-puzzle solve (client-asserted; anonymous is allowed). */
export const reportScriptedPuzzleCompletion = async (
  puzzleId: string,
): Promise<void> => {
  await handleResponse<SuccessResponse>(
    api.puzzles["scripted-completions"].$post({ json: { puzzleId } }),
  );
};

export const fetchBots = async (args: {
  variant: Variant;
  randomStart: boolean;
  boardWidth?: number;
  boardHeight?: number;
  placement?: BotPlacement;
}): Promise<ListBotsResponse> => {
  if (args.variant === "survival") {
    throw new Error("Survival games are not supported by this endpoint.");
  }
  return handleResponse<ListBotsResponse>(
    api.bots.$get({
      query: {
        variant: args.variant,
        randomStart: String(args.randomStart) as "true" | "false",
        boardWidth:
          args.boardWidth !== undefined ? String(args.boardWidth) : undefined,
        boardHeight:
          args.boardHeight !== undefined ? String(args.boardHeight) : undefined,
        placement: args.placement,
      },
    }),
  );
};

/** V3: Recommended bots - no timeControl (bot games are untimed) */
export const fetchRecommendedBots = async (args: {
  variant: Variant;
  randomStart: boolean;
}): Promise<ListRecommendedBotsResponse> => {
  // Bot discovery uses the true variant: bots register exactly what they serve
  // (custom-setup included), so collapsing here would list the wrong bots.
  if (args.variant === "survival")
    throw new Error("Survival games are not supported by this endpoint.");
  return handleResponse<ListRecommendedBotsResponse>(
    api.bots.recommended.$get({
      query: {
        variant: args.variant,
        randomStart: String(args.randomStart) as "true" | "false",
      },
    }),
  );
};

export const playVsBot = async (args: {
  botId: string;
  /** A bot game's setup, or a saved puzzle's wire config (no timeControl —
   *  bot games are untimed and the server supplies it). */
  config: BotGameSetup | SavedPuzzle["config"];
  hostAppearance?: PlayerAppearance;
  hostIsPlayer1?: boolean;
}): Promise<CreateBotGameResponse> => {
  // V3: Bot games are untimed - no timeControl in config
  if (args.config.variant === "survival") {
    throw new Error("Survival games are not supported by this endpoint.");
  }

  const config =
    !("randomStart" in args.config) && args.config.variant === "standard"
      ? {
          variant: args.config.variant,
          boardWidth: args.config.boardWidth,
          boardHeight: args.config.boardHeight,
          initialState: args.config
            .initialState as CustomSetupStandardInitialState,
        }
      : !("randomStart" in args.config) && args.config.variant === "classic"
        ? {
            variant: args.config.variant,
            boardWidth: args.config.boardWidth,
            boardHeight: args.config.boardHeight,
            initialState: args.config
              .initialState as CustomSetupClassicInitialState,
          }
        : {
            variant: args.config.variant,
            randomStart:
              "randomStart" in args.config ? args.config.randomStart : false,
            boardWidth: args.config.boardWidth,
            boardHeight: args.config.boardHeight,
          };

  return handleResponse<CreateBotGameResponse>(
    api.bots.play.$post({
      json: {
        botId: args.botId,
        config,
        hostAppearance: args.hostAppearance,
        hostIsPlayer1: args.hostIsPlayer1,
        anonymousId: getAnonymousId(),
      },
    }),
  );
};

/**
 * Server-authoritative puzzle launch (S-P1): the client names the puzzle (a
 * saved puzzle, or a stored game's position) and the server derives the
 * config, seat, and bot lead-in. The client never supplies a config, so Retry
 * and launch always recreate the real puzzle.
 *
 * A launch the server accepted is one puzzle game, so `puzzle_start` (task
 * 7db1b18a) is sent here: every way to start a puzzle (Solve it, the listing,
 * Retry) comes through this function, so no start goes uncounted or counts
 * twice. A refused launch throws before it.
 */
export const launchPuzzle = async (args: {
  botId: string;
  ref: PuzzleRef;
  hostAppearance?: PlayerAppearance;
}): Promise<CreateBotGameResponse> => {
  const common = {
    botId: args.botId,
    hostAppearance: args.hostAppearance,
    anonymousId: getAnonymousId(),
  };
  const response = await handleResponse<CreateBotGameResponse>(
    api.bots.play.$post({
      json:
        args.ref.kind === "saved"
          ? { ...common, puzzleId: args.ref.puzzleId }
          : {
              ...common,
              fromGame: { gameId: args.ref.gameId, ply: args.ref.ply },
            },
    }),
  );
  browserSendEvent(
    PUZZLE_START_EVENT,
    puzzleParams(args.ref, browserStorage("session")),
  );
  return response;
};

// Campaign progress API
import { completeLevelResponseSchema } from "../../../shared/contracts/campaign";

/**
 * There is deliberately no campaign-progress READER here any more.
 *
 * Since S-FOLD the campaign level list is the first section of /puzzles and its
 * completion state comes from `fetchPuzzleProgress` — one read for all three
 * sections. The server still serves GET /api/campaign/progress for browsers
 * running an older bundle (see server/routes/campaign.ts), but this bundle has
 * no reason to call it, and a second fetcher would invite a second query key
 * and a second invalidation back onto the page.
 */

/** Report a campaign level completion (client-asserted; anonymous is allowed). */
export const reportCampaignCompletion = async (
  levelId: string,
): Promise<void> => {
  const raw = await handleResponse<unknown>(
    api.campaign.complete.$post({ json: { levelId } }),
  );
  completeLevelResponseSchema.parse(raw);
};
