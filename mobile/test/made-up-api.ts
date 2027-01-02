/**
 * What the tests' servers answer in place of ours: puzzles, and the bot that
 * plays them. Puzzle 1 has an authored line too. Everything else is empty.
 */
import type {
  ListBotsResponse,
  ListRecommendedBotsResponse,
  ListedBot,
} from "../../shared/contracts/custom-bot-protocol.ts";
import type { SavedPuzzlesResponse } from "../../shared/contracts/puzzles.ts";
import { buildHandcraftedSeedRows } from "../../shared/domain/handcrafted-puzzle-rows.ts";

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

/** `path` is "/api/puzzles", for example. Undefined: nothing is made up. */
export const madeUpAnswer = (path: string): unknown =>
  ({
    "/api/me": { user: null },
    "/api/puzzles": PUZZLES,
    "/api/bots": BOTS,
    "/api/bots/recommended": RECOMMENDED,
  })[path];
