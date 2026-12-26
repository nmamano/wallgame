/**
 * Plays the local game in the app on the connected Android phone or emulator
 * and saves the phone's own screenshots, status bar included.
 *
 *   node mobile/test/android.ts <folder for the screenshots>
 */
import { disconnect, startApp } from "./android-app.ts";
import { playLocalGame } from "./local-game.ts";

const folder = process.argv[2];
if (!folder) throw new Error("usage: node mobile/test/android.ts <folder>");

const { page, touch, screenshot } = await startApp(folder);
try {
  await playLocalGame(page, touch, screenshot);
  console.log(`the game was played to its end at ${page.url()}`);
} catch (error) {
  await screenshot("failed");
  throw error;
} finally {
  await disconnect();
}
