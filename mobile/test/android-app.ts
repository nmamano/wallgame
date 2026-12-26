/** The app on the connected Android phone or emulator, for the tests. */
import { join } from "node:path";
import { _android } from "playwright";
import type { PagePoint } from "./local-game.ts";

const APP_ID = "io.wallgame.app";

const [device] = await _android.devices();
if (!device) throw new Error("no Android device is connected");
/**
 * Where the web view starts on the screen, below the status bar. Each line of
 * Android's view tree has the view's place in its parent, as "left,top-", so
 * the web view's place is the sum up to the root. (uiautomator would say it
 * directly, but it waits for a still screen, and the home page has motion.)
 */
const webViewCorner = (viewTree: string) => {
  const lines = viewTree.split("\n");
  let index = lines.findIndex((line) => line.includes("CapacitorWebView{"));
  if (index < 0) throw new Error("the app shows no web view");
  const indentOf = (line: string) => line.search(/\S/);
  let [left, top] = [0, 0];
  for (let indent = Infinity; index >= 0; index--) {
    const place = / (-?\d+),(-?\d+)--?\d+,-?\d+/.exec(lines[index]);
    if (indentOf(lines[index]) >= indent || !place) continue;
    indent = indentOf(lines[index]);
    left += Number(place[1]);
    top += Number(place[2]);
  }
  return { left, top };
};

export const closeApp = () => device.shell(`am force-stop ${APP_ID}`);

/**
 * Starts the app from nothing and returns its page. The app must be a debug
 * build: only that one opens its web view to a test.
 */
export const startApp = async (folder: string) => {
  await closeApp();
  await device.shell(`am start -W -n ${APP_ID}/.MainActivity`);
  const view = await device.webView({ pkg: APP_ID }, { timeout: 60_000 });
  const page = await view.page();
  page.setDefaultTimeout(30_000);
  const { left, top } = webViewCorner(
    String(await device.shell(`dumpsys activity ${APP_ID}`)),
  );
  return {
    page,
    touch: async (at: PagePoint) => {
      const scale = await page.evaluate(() => window.devicePixelRatio);
      await device.shell(
        `input tap ${Math.round(left + at.x * scale)} ${Math.round(top + at.y * scale)}`,
      );
    },
    screenshot: (name: string) =>
      device.screenshot({ path: join(folder, `android-${name}.png`) }),
  };
};

export const disconnect = () => device.close();
