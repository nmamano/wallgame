/**
 * What the tests' servers answer in place of ours: puzzles, the bot that plays
 * them, and an invite that waits for a friend. Puzzle 1 has an authored line too.
 * Everything else is empty.
 */
import type {
  ListBotsResponse,
  ListRecommendedBotsResponse,
  ListedBot,
} from "../../shared/contracts/custom-bot-protocol.ts";
import type {
  GameCreateResponse,
  ReadyGameResponse,
  ResolveGameAccessResponse,
} from "../../shared/contracts/games.ts";
import type { RankingResponse } from "../../shared/contracts/ranking.ts";
import type { SavedPuzzlesResponse } from "../../shared/contracts/puzzles.ts";
import { buildOrdinaryInitialState } from "../../shared/domain/game-configuration.ts";
import { GameState } from "../../shared/domain/game-state.ts";
import type {
  GameConfiguration,
  GameSnapshot,
} from "../../shared/domain/game-types.ts";
import { timeControlConfigFromPreset } from "../../shared/domain/game-utils.ts";
import { buildHandcraftedSeedRows } from "../../shared/domain/handcrafted-puzzle-rows.ts";
import { NAME_MAX } from "../../shared/domain/player-name.ts";

const PUZZLES: SavedPuzzlesResponse = {
  puzzles: buildHandcraftedSeedRows(1).map((row) => ({
    ...row,
    id: `row-${row.sortIndex}`,
    botLaunchReady: true,
    likes: 0,
    dislikes: 0,
    myVote: null,
  })),
};
const range = { min: 3, max: 12 };
/** Anybody can connect a bot and give it a name. The app must not show it. */
export const STRANGERS_BOT = "Rude words";
const strangersBot: ListedBot = {
  id: "stranger:bot",
  clientId: "stranger",
  botId: "bot",
  name: STRANGERS_BOT,
  isOfficial: false,
  isAnalysisBot: false,
  placement: "opponent",
  appearance: {},
  variants: {
    standard: { boardWidth: range, boardHeight: range, recommended: [] },
  },
};
const RECOMMENDED: ListRecommendedBotsResponse = {
  officialBots: "online",
  bots: [{ bot: strangersBot, boardWidth: 6, boardHeight: 6 }],
};
const BOTS: ListBotsResponse = {
  officialBots: "online",
  botsAreStarting: false,
  bots: [
    {
      id: "client:puzzle",
      clientId: "client",
      botId: "puzzle",
      name: "PuzzleBot",
      isOfficial: true,
      isAnalysisBot: true,
      placement: "puzzle",
      appearance: {},
      variants: {
        classic: { boardWidth: range, boardHeight: range, recommended: [] },
      },
    },
    strangersBot,
  ],
};

const RANKING: RankingResponse = {
  rows: [
    {
      rank: 1,
      displayName: "ada",
      displayLabel: "Ada",
      rating: 1500,
      peakRating: 1500,
      recordWins: 1,
      recordLosses: 0,
      createdAt: 0,
      lastGameAt: 0,
      provisional: false,
    },
  ],
  page: 1,
  pageSize: 100,
  hasMore: false,
};

const INVITE = "invite";
const SETUP = {
  variant: "standard",
  randomStart: false,
  boardWidth: 8,
  boardHeight: 8,
} as const;
const CONFIG: GameConfiguration = {
  ...SETUP,
  rated: false,
  timeControl: timeControlConfigFromPreset("rapid"),
  variantConfig: buildOrdinaryInitialState(SETUP),
};
const SNAPSHOT: GameSnapshot = {
  id: INVITE,
  status: "waiting",
  config: CONFIG,
  matchType: "friend",
  createdAt: 0,
  updatedAt: 0,
  players: [
    {
      role: "host",
      playerId: 1,
      displayName: "Kestrel".padEnd(NAME_MAX, "W"),
      connected: true,
      ready: true,
      configType: "human",
    },
    {
      role: "joiner",
      playerId: 2,
      displayName: "Open Seat",
      connected: false,
      ready: false,
      configType: "human",
    },
  ],
  matchScore: { 1: 0, 2: 0 },
};
/** As long as a real one. */
const SHARE_URL = "https://wallgame.io/game/zVyWRKqW";
const CREATED: GameCreateResponse = {
  gameId: INVITE,
  hostToken: "host",
  socketToken: "socket",
  shareUrl: SHARE_URL,
  snapshot: SNAPSHOT,
};
const start = new GameState(CONFIG, 0);
const HOST: ResolveGameAccessResponse = {
  kind: "player",
  gameId: INVITE,
  matchType: "friend",
  seat: { role: "host", playerId: 1, token: "host", socketToken: "socket" },
  matchStatus: SNAPSHOT,
  state: {
    status: start.status,
    turn: start.turn,
    moveCount: start.moveCount,
    timeLeft: start.timeLeft,
    lastMoveTime: start.lastMoveTime,
    pawns: start.pawns,
    walls: [],
    initialState: start.getInitialState(),
    history: [],
    config: CONFIG,
  },
  shareUrl: SHARE_URL,
};
const ABORTED: ReadyGameResponse = {
  success: true,
  snapshot: { ...SNAPSHOT, status: "aborted" },
};

/** `path` is "/api/puzzles", for example. Undefined: nothing is made up. */
export const madeUpAnswer = (path: string): unknown =>
  ({
    "/api/me": { user: null },
    "/api/puzzles": PUZZLES,
    "/api/bots": BOTS,
    "/api/ranking": RANKING,
    "/api/games": CREATED,
    [`/api/games/${INVITE}`]: HOST,
    [`/api/games/${INVITE}/abort`]: ABORTED,
    "/api/bots/recommended": RECOMMENDED,
  })[path];
