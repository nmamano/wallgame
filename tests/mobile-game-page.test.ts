/**
 * The phone app takes a new build of the site by a restart of its pages, and
 * never on a page that holds a game (mobile/web/game-page.ts). Each route of the
 * site stands in one of these two lists, so a new or renamed page fails here
 * until somebody says which kind it is.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isGamePage } from "../mobile/web/game-page";

const HOLDS_A_GAME = [
  "/game/$id",
  "/puzzle/game/$gameId/$ply",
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

  const address = (page: string) => page.replace(/\$\w+/g, "x1");
  expect(pages.filter((page) => isGamePage(address(page)))).toEqual(
    [...HOLDS_A_GAME].sort(),
  );
});
