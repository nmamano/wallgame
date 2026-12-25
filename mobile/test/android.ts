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
import { playLocalGame } from "./local-game.ts";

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
const screenshot = (name: string) =>
  device.screenshot({ path: join(folder, `android-${name}.png`) });

try {
  await playLocalGame(page, screenshot);
  console.log(`the game was played to its end at ${page.url()}`);
} catch (error) {
  await screenshot("failed");
  throw error;
} finally {
  await device.close();
}
