/**
 * What the player does on the connected Android phone or emulator, beyond one
 * game: a start in airplane mode, the back button and the back gesture, the light
 * touches, the screen that stays on, the share sheet, and large text. app-check.ts
 * has the same in Chrome, where the phone's side is made up.
 *
 *   APP_TEST_SERVER=... node mobile/test/feel.ts <folder for the screenshots>
 *
 * It needs an app made with APP_TEST_SERVER, and update-server.ts.
 */
import { appPage, disconnect, letGoOfPage, startApp } from "./android-app.ts";
import { OVERLAP_PX } from "./covered.ts";
import { cellCentre, playLocalGame } from "./local-game.ts";

const SERVER = process.env.APP_TEST_SERVER;
const folder = process.argv[2];
if (!SERVER || !folder)
  throw new Error("usage: APP_TEST_SERVER=... node feel.ts <folder>");

/** Longer than the time for a second press of "back" (lib/phone.ts). */
const NEW_PRESS_MS = 3000;

const must = (isTrue: boolean, what: string) => {
  if (!isTrue) throw new Error(what);
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (what: string, isTrue: () => Promise<boolean>) => {
  const end = Date.now() + 20_000;
  while (!(await isTrue())) {
    must(Date.now() < end, `not in 20 s: ${what}`);
    await sleep(300);
  }
};
const use = (build: "none" | "store") => fetch(`${SERVER}/test/use/${build}`);

let app = await startApp(folder);
const restart = async () => {
  app = await startApp(folder);
};
const shell = (command: string) => app.shell(command);

const home = () => app.page.getByText("Play vs AI").first();
const isPlaying = () =>
  app.page.evaluate(() => document.documentElement.dataset.appUse === "board");
const pressBack = () => shell("input keyevent KEYCODE_BACK");
const isInFront = async (name = "io.wallgame.app/.MainActivity") =>
  (await shell("dumpsys activity activities"))
    .split("\n")
    .some((line) => /topResumedActivity/i.test(line) && line.includes(name));
const keepsScreenOn = async () => {
  await letGoOfPage();
  await sleep(1000);
  const windows = await app.ourWindows();
  must(windows.length > 0, "the phone shows no window of ours");
  app = { ...app, page: await appPage() };
  const keeping = windows.filter((one) => one.includes("KEEP_SCREEN_ON"));
  // One time the home page had one, and the page had not asked for it (Android 37.2,
  // 2027-01-02). Perhaps the window of the app that was closed before.
  for (const one of keeping)
    console.log(`keeps the screen on: ${one.split("\n")[0]}`);
  return keeping.length > 0;
};

/** The phone's own list of our vibrations that it did not leave out. */
const vibrations = async () =>
  (await shell("dumpsys vibrator_manager"))
    .split("\n")
    .filter((line) => line.includes("io.wallgame.app"))
    .filter((line) => !/ignored/i.test(line));
const mustVibrate = async (
  times: number,
  what: string,
  act: () => Promise<unknown>,
) => {
  const before = (await vibrations()).length;
  await act();
  await sleep(1500);
  const after = await vibrations();
  const count = after.length - before;
  if (count !== times) {
    console.log(await shell("dumpsys vibrator_manager"));
    throw new Error(`${what}: ${count} vibrations, not ${times}`);
  }
  console.log(`${what}: ${count} vibrations`);
};

/** These need no touch of the phone itself: local-game.ts has that. */
const startLocalGame = async () => {
  const { page } = app;
  await page.getByText("Find Others").click();
  await page.getByText("Play Locally").click();
  const start = page.getByText("Start game");
  await start.waitFor();
  const randomStart = { name: "Random Start", checked: true };
  if (await page.getByRole("switch", randomStart).isVisible())
    await page.getByRole("switch", randomStart).click();
  await start.click();
  await page.locator("[data-board-coordinate]").first().waitFor();
};
/** A wall between two cells side by side. */
const touchWall = async (left: string, right: string) => {
  const [from, to] = [
    await cellCentre(app.page, left),
    await cellCentre(app.page, right),
  ];
  await app.touch({ x: (from.x + to.x) / 2, y: from.y });
};

const inAirplaneMode = async () => {
  await use("none");
  await shell("cmd connectivity airplane-mode enable");
  await restart();
  const { page } = app;
  await home().waitFor();
  console.log(
    `airplane mode: the page says online = ${await page.evaluate(() => navigator.onLine)}`,
  );
  await startLocalGame();
  await mustVibrate(1, "a wall in airplane mode", () => touchWall("d4", "e4"));
  await restart();
  await app.page
    .getByText("Puzzles", { exact: true })
    .filter({ visible: true })
    .click();
  const tapped = Date.now();
  await app.page.getByRole("heading", { name: "Campaign" }).waitFor();
  console.log(`the campaign came after ${Date.now() - tapped} ms`);
  await app.screenshot("5-airplane");
  await app.page.getByRole("button", { name: "Play" }).first().click();
  await app.page.locator("[data-board-coordinate]").first().waitFor();
  await app.page.goBack();
  await use("store");
  await shell("cmd connectivity airplane-mode disable");
  // Nobody taps.
  await app.page.getByRole("button", { name: "Solve" }).first().waitFor();
  console.log("the network is back, and the puzzles came by themselves");
};

const back = async () => {
  await use("none");
  await restart();
  await home().waitFor();
  must(!(await keepsScreenOn()), "the screen stays on on the home page");
  await app.page.getByRole("button", { name: "Open menu" }).click();
  const menu = app.page.getByRole("dialog");
  await menu.waitFor();
  await sleep(700);
  await pressBack();
  await menu.waitFor({ state: "detached" });
  must(await isInFront(), "back in the menu left the app");
  await pressBack();
  await until("back on the home page leaves the app", async () => {
    return !(await isInFront());
  });
  await app.show();
  await until("the app is back", isInFront);

  await startLocalGame();
  must(await keepsScreenOn(), "the screen may go dark in a game");
  const question = app.page.getByText("Press back again to leave").first();
  await pressBack();
  await question.waitFor();
  await app.screenshot("6-back");
  must(await isPlaying(), "one press left the game");

  // As most phones have it: a pull from an edge, where our board is too.
  await shell(
    "cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural",
  );
  await sleep(NEW_PRESS_MS);
  const [width, height] = /(\d+)x(\d+)/
    .exec(await shell("wm size"))!
    .slice(1)
    .map(Number);
  const y = Math.round(height / 2);
  for (const [from, to] of [
    [1, width / 2],
    [width - 2, width / 2],
  ]) {
    await question.waitFor({ state: "detached" });
    await shell(`input swipe ${from} ${y} ${Math.round(to)} ${y} 200`);
    await question.waitFor();
    must(await isPlaying(), `a pull from ${from} left the game`);
    await sleep(NEW_PRESS_MS);
  }
  await pressBack();
  await question.waitFor();
  await pressBack();
  await home().waitFor();
  must(!(await keepsScreenOn()), "the screen stays on after a game");
  console.log("back: menu, home page, a game, and both edges");
};

const touches = async () => {
  await use("none");
  await restart();
  await mustVibrate(1, "a whole game: only its end", () =>
    playLocalGame(app.page, app.touch, () => Promise.resolve()),
  );
  await pressBack();
  await home().waitFor();
  console.log("back after the end asks nothing");

  await startLocalGame();
  await mustVibrate(0, "a step", async () => {
    await app.touch(await cellCentre(app.page, "a8"));
    await app.touch(await cellCentre(app.page, "b7"));
  });
  // Player 2's turn.
  await mustVibrate(1, "a wall", () => touchWall("d4", "e4"));
  await shell("settings put system haptic_feedback_enabled 0");
  await mustVibrate(0, 'a wall with "Touch feedback" off', () =>
    touchWall("d2", "e2"),
  );
  await shell("settings put system haptic_feedback_enabled 1");
};

const shareSheet = async () => {
  await use("store");
  await restart();
  await app.page
    .getByText("Puzzles", { exact: true })
    .filter({ visible: true })
    .click();
  await app.page
    .getByRole("button", { name: /^Share 1/ })
    .first()
    .click();
  await until("the phone's share sheet", () => isInFront("Chooser"));
  await sleep(1500);
  await app.screenshot("7-share");
  await shell("uiautomator dump /sdcard/sheet.xml");
  must(
    (await shell("cat /sdcard/sheet.xml")).includes(
      `${SERVER}/solo-campaign/1`,
    ),
    "the share sheet does not show our link",
  );
  await pressBack();
  await until("the app is back after the sheet", isInFront);
  console.log("the share sheet shows our link");
};

const largeText = async () => {
  await use("none");
  await shell("settings put system font_scale 2.0");
  await restart();
  await home().waitFor();
  await startLocalGame();
  await sleep(1000);
  await app.screenshot("8-large-text");
  const [left, right] = [
    await cellCentre(app.page, "a8"),
    await cellCentre(app.page, "h8"),
  ];
  const boardWidth = ((right.x - left.x) / 7) * 8;
  const pageWidth = await app.page.evaluate(() => innerWidth);
  must(
    boardWidth > 0.95 * pageWidth,
    `large text: the board is ${boardWidth} of ${pageWidth} wide`,
  );
  const outside = await app.page.evaluate(
    (tolerance) =>
      [...document.querySelectorAll("button")]
        .filter((button) => button.checkVisibility())
        .filter((button) => {
          const box = button.getBoundingClientRect();
          return (
            box.left < -tolerance ||
            box.right > innerWidth + tolerance ||
            box.top < -tolerance ||
            box.bottom > innerHeight + tolerance
          );
        })
        .map((button) => button.ariaLabel ?? button.textContent),
    OVERLAP_PX,
  );
  must(
    outside.length === 0,
    `large text: not on the screen: ${outside.join()}`,
  );
  await shell("settings put system font_scale 1.0");
  console.log("large text: each button of a game is on the screen");
};

try {
  const permissions = await shell("dumpsys package io.wallgame.app");
  for (const name of ["VIBRATE", "ACCESS_NETWORK_STATE"])
    must(permissions.includes(`android.permission.${name}`), `no ${name}`);
  await inAirplaneMode();
  await back();
  await touches();
  await shareSheet();
  await largeText();
} catch (error) {
  await app.screenshot("feel-failed");
  throw error;
} finally {
  await disconnect();
}
