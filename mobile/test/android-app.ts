/** The app on the connected Android phone or emulator, for the tests. */
import { join } from "node:path";
import { _android } from "playwright";
import type { PagePoint } from "./local-game.ts";

const APP_ID = "io.wallgame.app";

const connect = async () => {
  const [found] = await _android.devices();
  if (!found) throw new Error("no Android device is connected");
  return found;
};
let device = await connect();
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
/** Also brings the app back when it runs already. */
const showApp = () => device.shell(`am start -W -n ${APP_ID}/.MainActivity`);

/**
 * Not by `pkg`: Playwright takes the app's name from the last line of "ps" that
 * has our process number anywhere, and that can be the line of another process.
 */
export const appPage = async () => {
  let pid = "";
  // "am start -W" can answer before the process is there.
  for (const end = Date.now() + 30_000; !pid; ) {
    if (Date.now() > end) throw new Error("the app did not start");
    pid = String(await device.shell(`pidof ${APP_ID}`)).trim();
  }
  const socketName = `webview_devtools_remote_${pid}`;
  const view = await device.webView({ socketName }, { timeout: 60_000 });
  const page = await view.page();
  page.setDefaultTimeout(30_000);
  return page;
};

/** What Android says about each window of our app. */
const ourWindows = async () =>
  String(await device.shell("dumpsys window windows"))
    .split(/\n {2}Window #/)
    .filter((part) => part.includes(`${APP_ID}/${APP_ID}.MainActivity`));

/**
 * Starts the app from nothing and returns its page. The app must be a debug
 * build: only that one opens its web view to a test.
 */
export const startApp = async (folder: string) => {
  await closeApp();
  await showApp();
  const page = await appPage();
  const { left, top } = webViewCorner(
    String(await device.shell(`dumpsys activity ${APP_ID}`)),
  );
  return {
    page,
    touch: async (at: PagePoint) => {
      // Not at the start: there the app can load its page again, for an update.
      const scale = await page.evaluate(() => window.devicePixelRatio);
      return device.shell(
        `input tap ${Math.round(left + at.x * scale)} ${Math.round(top + at.y * scale)}`,
      );
    },
    screenshot: (name: string) =>
      device.screenshot({ path: join(folder, `android-${name}.png`) }),
    shell: async (command: string) => String(await device.shell(command)),
    /** Brings the app back to the screen. */
    show: showApp,
    ourWindows,
    /** Is the clock dark, as it must be on a light page? */
    hasDarkClock: async () => {
      const ours = await ourWindows();
      const look = ours.map(
        (part) => /\bapr=([A-Z_ |]*)/.exec(part)?.[1] ?? "",
      );
      console.log(`the look of the phone's bars: ${JSON.stringify(look)}`);
      if (ours.length === 0)
        throw new Error("the phone shows no window of ours");
      return look.some((one) => one.includes("LIGHT_STATUS_BARS"));
    },
    /** The phone's own dark mode, not our page's theme. */
    setNightMode: async (isNight: boolean) => {
      const mode = isNight ? "yes" : "no";
      await device.shell(`cmd uimode night ${mode}`);
      const answer = String(await device.shell("cmd uimode night"));
      if (!answer.includes(`Night mode: ${mode}`))
        throw new Error(`the phone did not change its dark mode: ${answer}`);
    },
    /** The person is at the phone's home screen while `change` happens. */
    whileAway: async (change: () => Promise<void>) => {
      await device.shell("input keyevent KEYCODE_HOME");
      await page.waitForTimeout(1500);
      await change();
      await page.waitForTimeout(1500);
      await showApp();
    },
    /** As when the person turns the phone by 90 degrees; false turns it back. */
    turnSideways: async (isSideways: boolean) => {
      await device.shell("settings put system accelerometer_rotation 0");
      await device.shell(
        `settings put system user_rotation ${isSideways ? 1 : 0}`,
      );
    },
  };
};

/** What the phone shows now, also of another app, as Android's own list of texts. */
const shownTexts = async () => {
  await device.shell("uiautomator dump /sdcard/shown.xml");
  return String(await device.shell("cat /sdcard/shown.xml"));
};

/** Waits for a text of any app that is in front. Returns its middle. */
export const findText = async (text: string) => {
  for (const end = Date.now() + 60_000; Date.now() < end; ) {
    const node = (await shownTexts())
      .split("<node ")
      .find(
        (one) =>
          one.includes(`text="${text}"`) ||
          one.includes(`content-desc="${text}"`),
      );
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node ?? "");
    if (bounds) {
      const [left, top, right, bottom] = bounds.slice(1).map(Number);
      return {
        x: Math.round((left + right) / 2),
        y: Math.round((top + bottom) / 2),
      };
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`the phone does not show "${text}": ${await shownTexts()}`);
};

export const tapText = async (text: string) => {
  const { x, y } = await findText(text);
  await device.shell(`input tap ${x} ${y}`);
};

export const disconnect = () => device.close();

/**
 * While Playwright holds the page, it stays "visible" and the screen stays on. So
 * for a look at these, it must let go. The page from before is lost: appPage().
 */
export const letGoOfPage = async () => {
  await disconnect();
  device = await connect();
};

/**
 * The person presses "Home" and comes back after `ms`. The page itself must note
 * what happens.
 */
export const leaveAndComeBack = async (ms: number) => {
  await letGoOfPage();
  await device.shell("input keyevent KEYCODE_HOME");
  await new Promise((done) => setTimeout(done, ms));
  await showApp();
  return appPage();
};
