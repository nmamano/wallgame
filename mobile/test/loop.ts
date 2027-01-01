import { disconnect, leaveAndComeBack, startApp } from "./android-app.ts";

const start = Date.now();
const say = (text: string) =>
  console.log(((Date.now() - start) / 1000).toFixed(1), text);
process.on("exit", (code) => say(`LOOP exit ${code}`));
const app = await startApp("/tmp");
await app.page.getByText("Play vs AI").first().waitFor();
say(await app.page.evaluate(() => navigator.userAgent));
for (let i = 1; i <= 12; i++) {
  const page = await leaveAndComeBack(1500);
  say(`back ${i}: ${await page.evaluate(() => document.visibilityState)}`);
}
await disconnect();
