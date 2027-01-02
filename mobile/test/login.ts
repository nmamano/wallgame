/**
 * The login on the connected Android phone or emulator, with the phone's own browser
 * and its own file for the token. app-check.ts has the page's side, with a made-up
 * phone.
 *
 *   APP_TEST_SERVER=... node mobile/test/login.ts <folder for the screenshots>
 *
 * It needs an app made with APP_TEST_SERVER, and update-server.ts.
 */
import {
  appPage,
  closeApp,
  disconnect,
  findText,
  letGoOfPage,
  startApp,
  tapText,
} from "./android-app.ts";

const SERVER = process.env.APP_TEST_SERVER;
const folder = process.argv[2];
if (!SERVER || !folder)
  throw new Error("usage: APP_TEST_SERVER=... node login.ts <folder>");

const APP_ID = "io.wallgame.app";
const PAGE = "https://localhost";
/** What a tap on the app's icon sends. */
const ICON = `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n ${APP_ID}/.MainActivity`;

const must = (isTrue: boolean, what: string) => {
  if (!isTrue) throw new Error(what);
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

let app = await startApp(folder);
const shell = (command: string) => app.shell(command);
const inFront = async () =>
  (await shell("dumpsys activity activities"))
    .split("\n")
    .find((line) => /topResumedActivity/i.test(line)) ?? "";
const until = async (what: string, isTrue: () => Promise<boolean>) => {
  for (const end = Date.now() + 30_000; !(await isTrue()); await sleep(500))
    must(
      Date.now() < end,
      `not in 30 s: ${what}; in front: ${await inFront()}`,
    );
};
const appIsInFront = async () => (await inFront()).includes(APP_ID);

const logIn = () => app.page.getByRole("link", { name: "Log in", exact: true });
const player = () => app.page.getByRole("heading", { name: "Profile — Emmy" });
const openWindow = async () => {
  await app.page.goto(`${PAGE}/profile`);
  await logIn().click();
  await until("the sign-in window", async () => !(await appIsInFront()));
  await findText("I am Emmy");
};
const closeWindow = async () => {
  // Over its first page a new Chrome can show a tip ("Minimize tab to return to it
  // later"). Then the first "back" closes only that (Android 36.1, 2027-01-02).
  for (let presses = 0; presses < 2 && !(await appIsInFront()); presses += 1) {
    await shell("input keyevent KEYCODE_BACK");
    for (const end = Date.now() + 5000; Date.now() < end; await sleep(500))
      if (await appIsInFront()) break;
  }
  await until("the app, after the window was closed", appIsInFront);
};
const logOut = async () => {
  await app.page.goto(`${PAGE}/profile`);
  await app.page.getByRole("button", { name: "Log out" }).click();
  await app.page.waitForURL(`${PAGE}/`);
};
const savedToken = () => shell(`run-as ${APP_ID} cat no_backup/login`);

const prepare = async () => {
  // A new Chrome asks its own questions first.
  await shell(
    "echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line",
  );
  await shell("am set-debug-app --persistent com.android.chrome");
  const browser = await shell(
    "cmd package resolve-activity --brief -a android.intent.action.VIEW -d https://example.com",
  );
  console.log(`the phone's browser: ${browser.trim()}`);
  // Our server's file will say this (step 10).
  await shell(
    `pm set-app-links --package ${APP_ID} STATE_APPROVED wallgame.io`,
  );
  console.log(await shell(`pm get-app-links ${APP_ID}`));
};

try {
  await prepare();
  await fetch(`${SERVER}/test/use/store`);
  app = await startApp(folder);

  await openWindow();
  await app.screenshot("9-sign-in-window");
  await closeWindow();
  await logIn().waitFor();
  console.log("a closed window: nothing happened");

  // The code is in the mail app: the player goes there and comes back by the icon.
  await openWindow();
  const window = await inFront();
  await shell("input keyevent KEYCODE_HOME");
  await sleep(2000);
  await shell(ICON);
  await sleep(2000);
  must(
    !(await appIsInFront()),
    `the icon closed the sign-in window: ${window} became ${await inFront()}`,
  );
  await tapText("I am Emmy");
  await until("the app, after the sign-in", appIsInFront);
  // The page under the window can show the player already, before the new page.
  await sleep(3000);
  await player().waitFor();
  await app.screenshot("10-signed-in");
  must(
    /^[\w-]{43}$/.test(await savedToken()),
    "the token is not in the folder that no backup takes",
  );

  await app.page.goto(`${PAGE}/game/invite`);
  await until("a socket with a ticket", async () =>
    (await (await fetch(`${SERVER}/test/log`)).text()).includes(
      "a good ticket",
    ),
  );
  app = await startApp(folder);
  await app.page.goto(`${PAGE}/profile`);
  await player().waitFor();
  console.log("a new start of the app is signed in");

  await logOut();
  must(
    !/^[\w-]{43}$/.test(await savedToken()),
    "the token is still there after the log-out",
  );
  app = await startApp(folder);
  await app.page.goto(`${PAGE}/profile`);
  await logIn().waitFor();

  // Android ends our app while the player is in the window. An older address has started
  // this app, and the phone gives it to the app that starts again, before the new one.
  await letGoOfPage();
  await closeApp();
  await shell(
    `am start -W -n ${APP_ID}/.LoginReturn -a android.intent.action.VIEW -d 'https://wallgame.io/app/auth?code=old'`,
  );
  app = { ...app, page: await appPage() };
  await openWindow();
  await sleep(3000); // The phone saves the verifier now and then, not at once.
  await letGoOfPage();
  const pid = (await shell(`pidof ${APP_ID}`)).trim();
  await shell(`run-as ${APP_ID} kill -9 ${pid}`);
  await sleep(1000);
  must((await shell(`pidof ${APP_ID}`)).trim() !== pid, "the app still runs");
  await tapText("I am Emmy");
  await until("the app, which starts again", appIsInFront);
  app = { ...app, page: await appPage() };
  await player().waitFor();
  console.log("the sign-in goes on in an app that started again");
} catch (error) {
  await app.screenshot("login-failed");
  throw error;
} finally {
  await closeApp();
  await disconnect();
}
