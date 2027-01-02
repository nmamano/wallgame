/**
 * Plays the local game in the app on the connected Android phone or emulator
 * and saves the phone's own screenshots, status bar included. Then: is the song
 * silent while the app is off the screen?
 *
 *   node mobile/test/android.ts <folder for the screenshots>
 */
import { disconnect, leaveAndComeBack, startApp } from "./android-app.ts";
import { playLocalGame } from "./local-game.ts";
import { checkEdges } from "./edges.ts";
import { checkSongLog, noteSong, songLog } from "./song.ts";

/** A hidden page's clock ticks once a second. Much later, Android may freeze it. */
const AWAY_MS = 7000;

const folder = process.argv[2];
if (!folder) throw new Error("usage: node mobile/test/android.ts <folder>");

const app = await startApp(folder);
const { page, touch, screenshot } = app;
try {
  const { mustStayClear } = await checkEdges(app);
  await noteSong(page);
  await playLocalGame(page, touch, async (name) => {
    await screenshot(name);
    await mustStayClear(name);
  });
  console.log(`the game was played to its end at ${page.url()}`);

  const samePage = await leaveAndComeBack(AWAY_MS);
  await samePage.waitForTimeout(3000);
  checkSongLog(await songLog(samePage));
} catch (error) {
  await screenshot("failed");
  throw error;
} finally {
  await disconnect();
}
