/**
 * Lab games (Wall Game PM, 2026-12-06; Nil's GO, ask 652be74a: "Yes, lab
 * games. But still label the games as bro vs bot"): games between our
 * official bots, played on the 4090 and never on wallgame.io. A lab game is
 * one file, the exact body GET /api/games/:id returns for a finished game,
 * with gameId "lab-<UTC day>-<nn>" and source "lab". It lives at
 * <LAB_ROOT>/<UTC day>/<gameId>.json on the 4090 and on auntie-2 (Wall Game
 * Bot Worker, 2026-12-06), and a day folder is complete only when it holds
 * DONE.
 *
 * This module is the one place that tells a lab game from a site game, by
 * its id: the list (edl.mjs) and the daily app hold only the id, and the
 * renderer checks that the file's own source says "lab" too.
 */
import { join } from "node:path";
import { botCoatOf } from "../../shared/domain/pawn-styles.ts";

/** The prefix of every lab game id; no site id starts with it. */
export const LAB_PREFIX = "lab-";

/** Whether `gameId` names a lab game. @param {unknown} gameId */
export const isLabGame = (gameId) =>
  typeof gameId === "string" && gameId.startsWith(LAB_PREFIX);

/** "lab-2026-12-06-07" -> its UTC day and number. */
const LAB_ID = /^lab-(\d{4}-\d{2}-\d{2})-(\d{2,})$/;

/**
 * The file of lab game `gameId` under `root`, or null when the id is not a
 * lab id of the form lab-<UTC day>-<nn>.
 * @param {string} root
 * @param {string} gameId
 */
export const labFileOf = (root, gameId) => {
  const m = LAB_ID.exec(gameId);
  return m ? join(root, m[1], `${gameId}.json`) : null;
};

/**
 * Why `body` is not lab game `gameId` as the replay page reads it, or null.
 * @param {any} body the file's JSON
 * @param {string} gameId
 */
export const labBodyProblem = (body, gameId) => {
  if (!body || typeof body !== "object")
    return "the lab file is not a JSON object";
  if (body.source !== "lab") {
    return `the lab file's source is ${JSON.stringify(body.source)}, not "lab"`;
  }
  if (body.gameId !== gameId) {
    return `the lab file's gameId is ${JSON.stringify(body.gameId)}, not ${gameId}`;
  }
  if (body.kind !== "replay") {
    return `the lab file's kind is ${JSON.stringify(body.kind)}, not "replay" (a finished game)`;
  }
  return null;
};

/**
 * `body` with each bot's coat. The lab writes the bot's sticker (catSkin), as
 * the site's rows do; the site's server maps it when it reads a row
 * (replay-assembly.ts), and a lab file has no server.
 * @param {any} body a body that labBodyProblem found right
 */
export const withBotCoats = (body) => ({
  ...body,
  matchStatus: {
    ...body.matchStatus,
    players: body.matchStatus.players.map((p) => {
      const botCoat = p.appearance?.botCoat ?? botCoatOf(p.appearance?.catSkin);
      return p.configType === "bot" && botCoat
        ? { ...p, appearance: { ...p.appearance, botCoat } }
        : p;
    }),
  },
});

/**
 * A link to one game's page or one puzzle in `text`: /game/<id> or
 * /go/<n>. A lab game has no page on the site, so none of its words may
 * point to one (Wall Game PM, 2026-12-06). The plain /go (the play page)
 * names no game.
 * @param {string} text
 */
export const gameLinkIn = (text) =>
  /\/game\/[A-Za-z0-9_-]|\/go\/\d/i.test(text);
