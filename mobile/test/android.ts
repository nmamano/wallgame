/**
 * Plays the local game in the app on the connected Android phone or emulator
 * and saves the phone's own screenshots, status bar included.
 *
 *   node mobile/test/android.ts <folder for the screenshots>
 *
 * The app must be a debug build: only that one opens its web view to a test.
 */
import { join } from "node:path";
import { _android } from "playwright";
import { playLocalGame, type PagePoint } from "./local-game.ts";

const APP_ID = "io.wallgame.app";
const folder = process.argv[2];
if (!folder) throw new Error("usage: node mobile/test/android.ts <folder>");

const [device] = await _android.devices();
if (!device) throw new Error("no Android device is connected");
await device.shell(`am force-stop ${APP_ID}`);
await device.shell(`am start -W -n ${APP_ID}/.MainActivity`);
const view = await device.webView({ pkg: APP_ID }, { timeout: 60_000 });
const page = await view.page();
page.setDefaultTimeout(30_000);

/** Where the web view starts on the screen, below the status bar. */
const screen = String(await device.shell("uiautomator dump /dev/tty"));
const bounds =
  /class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]/.exec(screen);
if (!bounds) throw new Error("the app shows no web view");
const [left, top] = [Number(bounds[1]), Number(bounds[2])];
const scale = await page.evaluate(() => window.devicePixelRatio);
const touch = (at: PagePoint) =>
  device.shell(
    `input tap ${Math.round(left + at.x * scale)} ${Math.round(top + at.y * scale)}`,
  );
const screenshot = (name: string) =>
  device.screenshot({ path: join(folder, `android-${name}.png`) });

try {
  await playLocalGame(page, touch, screenshot);
  console.log(`the game was played to its end at ${page.url()}`);
} catch (error) {
  await screenshot("failed");
  throw error;
} finally {
  await device.close();
}
