/** Pictures of the same moments in the app of today and of this branch, on one phone. */
import { execFileSync } from "node:child_process";
import { disconnect, startApp } from "./android-app.ts";

const [folder, ...apks] = process.argv.slice(2);
const adb = `${process.env.ANDROID_HOME}/platform-tools/adb`;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

for (const pair of apks) {
  const [name, apk] = pair.split("=");
  execFileSync(adb, ["shell", "am", "force-stop", "io.wallgame.app"]);
  execFileSync(adb, ["install", "-r", apk]);
  let app = await startApp(folder);
  const restart = async () => {
    app = await startApp(folder);
    await app.page.getByText("Play vs AI").first().waitFor();
  };
  const toPuzzles = () =>
    app.page
      .getByText("Puzzles", { exact: true })
      .filter({ visible: true })
      .first()
      .click();
  const startGame = async () => {
    const { page } = app;
    await page.getByText("Find Others").click();
    await page.getByText("Play Locally").click();
    await page.getByText("Start game").waitFor();
    const random = { name: "Random Start", checked: true };
    if (await page.getByRole("switch", random).isVisible())
      await page.getByRole("switch", random).click();
    await page.getByText("Start game").click();
    await page.locator("[data-board-coordinate]").first().waitFor();
    await wait(1500);
  };

  await app.shell("cmd connectivity airplane-mode enable");
  await wait(3000);
  await restart();
  await wait(3000);
  await toPuzzles();
  for (const seconds of [3, 10]) {
    await wait(seconds * 1000);
    await app.screenshot(`${name}-airplane-${seconds}`);
  }
  await app.shell("cmd connectivity airplane-mode disable");
  await wait(5000);

  await restart();
  await toPuzzles();
  await app.page
    .getByRole("button", { name: /^Share 1/ })
    .first()
    .click({ timeout: 60_000 });
  await wait(600);
  await app.screenshot(`${name}-share-soon`);
  await wait(3000);
  await app.screenshot(`${name}-share-later`);

  await restart();
  await startGame();
  await app.screenshot(`${name}-game`);
  await app.shell("input keyevent KEYCODE_BACK");
  await wait(700);
  await app.screenshot(`${name}-back`);

  for (const size of ["1.3", "2.0"]) {
    await app.shell(`settings put system font_scale ${size}`);
    await restart();
    await wait(9000);
    await app.screenshot(`${name}-home-text-${size}`);
    await startGame();
    await app.screenshot(`${name}-game-text-${size}`);
  }
  await app.shell("settings put system font_scale 1.0");
  console.log(`${name}: done`);
}
await disconnect();
