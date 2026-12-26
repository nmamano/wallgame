/**
 * The pages that hold a game or a board in memory: a restart would lose it. The
 * addresses are the site's (frontend/src/routes); tests/mobile-game-page.test.ts
 * fails when a page is new or gets another address.
 */
export const isGamePage = (pathname: string) =>
  /^\/((game|puzzle|puzzles|solo-campaign)\/.|study-board\/?$)/.test(pathname);
