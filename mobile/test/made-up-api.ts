/**
 * What the tests' servers answer in place of ours: puzzles, and the bot that
 * plays them. Puzzle 1 has an authored line too. Everything else is empty.
 */
import type { ListBotsResponse } from "../../shared/contracts/custom-bot-protocol.ts";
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
  ],
};

/** `path` is "/api/puzzles", for example. Undefined: nothing is made up. */
export const madeUpAnswer = (path: string): unknown =>
  ({
    "/api/me": { user: null },
    "/api/puzzles": PUZZLES,
    "/api/bots": BOTS,
  })[path];
