/**
 * The phone app takes a new build of the site by a restart of its page, and never
 * while the page holds a game (frontend/src/lib/app-update.ts). Each route of the
 * site stands in one of these two lists, so a new or renamed page fails here
 * until somebody says which kind it is.
 *
 * This finds a page without the mark. mobile/test/app-check.ts finds a mark that
 * is not there at the right time.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const HOLDS_A_GAME = [
  "/game/$id",
  "/puzzles/$id",
  "/solo-campaign/$id",
  "/study-board",
];
const HOLDS_NO_GAME = [
  "/",
  "/about",
  "/generated-candidates",
  "/learn",
  "/live-games",
  "/past-games",
  "/play",
  "/privacy",
  "/profile",
  // It draws a board, but has only a button.
  "/puzzle/game/$gameId/$ply",
  "/puzzles",
  "/ranking",
  "/settings",
  "/solo-campaign",
  "/terms",
];

test("the app restarts on no page that holds a game", () => {
  const tree = readFileSync(
    new URL("../frontend/src/routeTree.gen.ts", import.meta.url),
    "utf8",
  );
  const routes = /\n {2}to:((?:\s*\| '[^']+')+)/.exec(tree)?.[1] ?? "";
  const pages = [...routes.matchAll(/'([^']+)'/g)].map(([, page]) => page);
  expect(pages.sort()).toEqual([...HOLDS_A_GAME, ...HOLDS_NO_GAME].sort());

  const marks = (page: string) =>
    readFileSync(
      new URL(
        `../frontend/src/routes/${page.slice(1).replaceAll("/", ".")}.tsx`,
        import.meta.url,
      ),
      "utf8",
    ).includes("useAppHold(");
  expect(HOLDS_A_GAME.filter((page) => !marks(page))).toEqual([]);
});
