/** Pictures on this phone: its own home screen and settings, then our app of today and of this branch. */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { disconnect, startApp } from "./android-app.ts";
import { playLocalGame } from "./local-game.ts";

const [folder, ...apks] = process.argv.slice(2);
const adb = `${process.env.ANDROID_HOME}/platform-tools/adb`;
const run = (...words: string[]) =>
  execFileSync(adb, words, { maxBuffer: 1 << 28 });
const picture = (name: string) =>
  writeFileSync(`${folder}/${name}.png`, run("exec-out", "screencap", "-p"));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

run("shell", "input", "keyevent", "KEYCODE_HOME");
await wait(3000);
picture("phone-home");
run("shell", "am", "start", "-W", "-a", "android.settings.SETTINGS");
await wait(5000);
picture("phone-settings");
run("shell", "input", "keyevent", "KEYCODE_HOME");

for (const pair of apks) {
  const [name, apk] = pair.split("=");
  run("install", "-r", apk);
  const app = await startApp(folder);
  const { page, touch } = app;
  await page.getByText("No official bot is available").waitFor();
  picture(`${name}-home`);
  const press = async (label: string) => {
    const box = await page.getByRole("button", { name: label }).boundingBox();
    if (!box) throw new Error(`no ${label}`);
    await touch({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.waitForTimeout(2000);
  };
  await press("Switch to light theme");
  picture(`${name}-light`);
  await wait(15_000);
  picture(`${name}-light-later`);
  await press("Switch to dark theme");
  await playLocalGame(page, touch, (step) => {
    picture(`${name}-game-${step}`);
    return Promise.resolve();
  });
  console.log(`${name}: done`);
}
await disconnect();
