/** How often does Playwright give our web view the name of another app, and do we find it each time? */
import { _android } from "playwright";

const APP_ID = "io.wallgame.app";
const start = Date.now();
let [wrong, found] = [0, 0];
for (let i = 0; i < 300; i++) {
  const [device] = await _android.devices();
  if (i % 20 === 0) {
    // A new process number.
    await device.shell(`am force-stop ${APP_ID}`);
    await device.shell(`am start -W -n ${APP_ID}/.MainActivity`);
    await new Promise((done) => setTimeout(done, 3000));
  }
  const pid = String(await device.shell(`pidof ${APP_ID}`)).trim();
  const ours = device.webViews().find((view) => view.pid() === Number(pid));
  if (ours && ours.pkg() !== APP_ID) {
    wrong++;
    const lines = String(await device.shell(`ps -A | grep ${pid}`)).trim();
    console.log(
      `WRONG at ${i}: our ${pid} is called "${ours.pkg()}"\n${lines}`,
    );
  }
  if (i % 10 === 5 || (ours && ours.pkg() !== APP_ID)) {
    const socketName = `webview_devtools_remote_${pid}`;
    const view = await device.webView({ socketName }, { timeout: 20_000 });
    const page = await view.page();
    const origin = await page.evaluate(() => location.origin);
    console.log(`found at ${i}: ${origin}`);
    found++;
  }
  await device.close();
}
const seconds = Math.round((Date.now() - start) / 1000);
console.log(
  `ATTACH ${wrong} of 300 wrong names; page found ${found} times; ${seconds} s`,
);
process.exit(0);
