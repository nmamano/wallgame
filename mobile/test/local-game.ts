/**
 * One whole two-player game on one phone, by touch, from the home page to the
 * winner. The iOS test (ios-ui-test/LocalGameTest.swift) does the same steps.
 *
 * Without Random Start the board has no walls. Player 1's cat crosses it from
 * a8 to player 2's mouse on h1, two steps a turn; player 2's cat only steps
 * down and up. The second step ends a turn, so no button is needed.
 */
import type { Locator, Page } from "playwright";

const PLAYER_1_CAT = ["a8", "b7", "c6", "d5", "e4", "f3", "g2", "h1"];
const PLAYER_2_CAT = ["h8", "h6", "h8", "h6", "h8", "h6", "h8"];

/** A cell's centre, from the board's own labels: "a" to "h" and "1" to "8". */
export const cellCentre = async (page: Page, cell: string) => {
  const board = page.locator("[data-board-coordinate]");
  const file = board.getByText(cell[0], { exact: true });
  const rank = board.getByText(cell[1], { exact: true });
  const [column, row] = await Promise.all(
    [file, rank].map((label) => label.locator("..").boundingBox()),
  );
  if (!column || !row) throw new Error(`no cell ${cell} on the board`);
  return { x: column.x + column.width / 2, y: row.y + row.height / 2 };
};

/** A point of the page, in its own pixels. */
export interface PagePoint {
  x: number;
  y: number;
}

/**
 * `touch` must be a tap of the phone itself. Touches through Chrome's debug
 * protocol are not the same in Android's web view: each click comes 0.3 s late,
 * and a second touch in that time drops it (measured 2026-12-25).
 */
export const playLocalGame = async (
  page: Page,
  touch: (at: PagePoint) => Promise<unknown>,
  screenshot: (name: string) => Promise<unknown>,
): Promise<void> => {
  const tap = async (element: Locator) => {
    await element.scrollIntoViewIfNeeded();
    const box = await element.boundingBox();
    if (!box) throw new Error("the element to tap is not on the screen");
    await touch({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  };

  await page.getByText("Play vs AI").first().waitFor();
  // With no server, this message takes the place of the bot cards some seconds
  // after the start, and the buttons below it move up. A tap that is on its way
  // then misses its button (seen on 2026-12-26).
  await page.getByText("No official bot is available").waitFor();
  await screenshot("1-home");
  await tap(page.getByText("Find Others"));
  await tap(page.getByText("Play Locally"));
  // "Find Others" has the same switch, but only "Play Locally" has this button.
  const start = page.getByText("Start game");
  await start.waitFor();
  // The app remembers the choice of the last game.
  const isOn = { name: "Random Start", checked: true };
  if (await page.getByRole("switch", isOn).isVisible())
    await tap(page.getByRole("switch", isOn));
  await page.getByRole("switch", { ...isOn, checked: false }).waitFor();
  await tap(start);

  await page.locator("[data-board-coordinate]").first().waitFor();
  await screenshot("2-start");
  for (let turn = 1; turn < PLAYER_1_CAT.length; turn++) {
    for (const cat of [PLAYER_1_CAT, PLAYER_2_CAT]) {
      if (turn >= cat.length) continue;
      await touch(await cellCentre(page, cat[turn - 1]));
      await touch(await cellCentre(page, cat[turn]));
      await page.waitForTimeout(400);
    }
    if (turn === 3) await screenshot("3-middle");
  }
  await page
    .getByText(/wins|won/i)
    .first()
    .waitFor();
  await screenshot("4-end");
};
