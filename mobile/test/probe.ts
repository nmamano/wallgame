// Temporary: which touches reach the board in Android's web view?
import { join } from "node:path";
import { _android } from "playwright";
const APP_ID = "io.wallgame.app";
const [device] = await _android.devices();
await device.shell(`am force-stop ${APP_ID}`);
await device.shell(`am start -W -n ${APP_ID}/.MainActivity`);
const page = await (
  await device.webView({ pkg: APP_ID }, { timeout: 60_000 })
).page();
page.setDefaultTimeout(30_000);
const cdp = await page.context().newCDPSession(page);
console.log(
  "UA",
  await page.evaluate(
    () =>
      `${navigator.userAgent} dpr ${devicePixelRatio} ${innerWidth}x${innerHeight} vv ${visualViewport?.scale}`,
  ),
);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cell = async (q: string) => {
  const at = async (t: string) =>
    (await page
      .locator("[data-board-coordinate]")
      .getByText(t, { exact: true })
      .locator("..")
      .boundingBox())!;
  const [f, r] = [await at(q[0]), await at(q[1])];
  return { x: f.x + f.width / 2, y: r.y + r.height / 2 };
};
const touch = async (p: { x: number; y: number }) => {
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [p],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
};
const top = async () => {
  // The web view's place on the screen, from the phone's own view tree.
  const xml = String(await device.shell("uiautomator dump /dev/tty"));
  const m = /class="android.webkit.WebView"[^>]*bounds="\[(\d+),(\d+)\]/.exec(
    xml,
  );
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
};
const run = async (
  name: string,
  options: { gap: number; css?: boolean; phone?: boolean },
) => {
  await page.evaluate(() => {
    location.href = "/play";
  });
  await page.getByText("Play Locally").waitFor();
  await sleep(1500);
  await page.getByText("Play Locally").click();
  await page.getByRole("switch").first().click();
  await page.getByText("Start game").click();
  await page.locator("[data-board-coordinate]").first().waitFor();
  await sleep(5000);
  await page.evaluate((css) => {
    if (css) document.documentElement.style.touchAction = "manipulation";
    if (css)
      document.head.insertAdjacentHTML(
        "beforeend",
        "<style>*{touch-action:manipulation}</style>",
      );
    const w = window as unknown as { log: string[] };
    w.log = [];
    const t0 = performance.now();
    for (const type of [
      "touchstart",
      "touchend",
      "touchcancel",
      "click",
      "dblclick",
      "dragstart",
      "contextmenu",
      "gesturestart",
    ])
      document.addEventListener(
        type,
        (e) =>
          w.log.push(
            `${Math.round(performance.now() - t0)}:${type}@${(e.target as Element).tagName}.${String((e.target as Element).className).slice(0, 24)}`,
          ),
        true,
      );
  }, options.css ?? false);
  const [a, b] = [await cell("a8"), await cell("b7")];
  if (options.phone) {
    const o = await top();
    const dpr = await page.evaluate(() => devicePixelRatio);
    const tap = (p: { x: number; y: number }) =>
      device.shell(
        `input tap ${Math.round(o.x + p.x * dpr)} ${Math.round(o.y + p.y * dpr)}`,
      );
    await tap(a);
    await sleep(options.gap);
    await tap(b);
  } else {
    await touch(a);
    await sleep(options.gap);
    await touch(b);
  }
  await sleep(2500);
  const moved = (await page.locator("body").innerText()).includes("Cb7");
  console.log(
    `PROBE ${name} moved=${moved}\n   ${(await page.evaluate(() => (window as unknown as { log: string[] }).log)).join("\n   ")}`,
  );
  await device.screenshot({
    path: join(process.argv[2], `android-probe-${name}.png`),
  });
};
for (const [name, options] of [
  ["gap0", { gap: 0 }],
  ["gap150", { gap: 150 }],
  ["gap600", { gap: 600 }],
  ["gap0-css", { gap: 0, css: true }],
  ["phone-gap0", { gap: 0, phone: true }],
  ["phone-gap600", { gap: 600, phone: true }],
] as const) {
  try {
    await run(name, options);
  } catch (e) {
    console.log(`PROBE ${name} ERROR ${String(e).slice(0, 300)}`);
  }
}
await device.close();
