/**
 * The edges of an Android phone's screen: nothing of ours lies under the clock or
 * the home bar, the clock can be read on both themes (look at the pictures), and a
 * phone that is turned keeps the page upright. The iOS test does the same
 * (ios-ui-test/LocalGameTest.swift, testEdges).
 */
import type { Locator } from "playwright";
import type { startApp } from "./android-app.ts";
import { coveredAt } from "./covered.ts";

export const checkEdges = async ({
  page,
  touch,
  screenshot,
  turnSideways,
  setNightMode,
  whileAway,
  hasDarkClock,
}: Awaited<ReturnType<typeof startApp>>) => {
  const { userAgent, top, bottom } = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position:fixed;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)";
    document.body.append(probe);
    const { paddingTop, paddingBottom } = getComputedStyle(probe);
    probe.remove();
    return {
      userAgent: navigator.userAgent,
      top: parseFloat(paddingTop),
      bottom: parseFloat(paddingBottom),
    };
  });
  // With an older web view, Capacitor puts the page between the phone's bars.
  const isUnder = Number(/Chrome\/(\d+)/.exec(userAgent)?.[1]) >= 140;
  console.log(`${userAgent}: the clock has ${top}, the bar ${bottom}`);
  if (isUnder ? top === 0 : top > 0)
    throw new Error("the page does not know the edges of the screen");
  const mustStayClear = async (name: string) => {
    const covered = await coveredAt(page, { top, bottom });
    if (covered.atTop.length + covered.atBottom.length > 0)
      throw new Error(`${name}: covered ${JSON.stringify(covered)}`);
  };
  const tap = async (element: Locator) => {
    const box = await element.boundingBox();
    if (!box) throw new Error("the element to tap is not on the screen");
    await touch({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  };

  /** The clock's colour, and behind both bars the page's own, in the picture. */
  const clockMustBe = async (colour: "dark" | "light") => {
    if ((await hasDarkClock()) !== (colour === "dark"))
      throw new Error(`the clock is not ${colour}`);
    const picture = (await screenshot(`0-${colour}-clock`)).toString("base64");
    const [own, ...bars] = await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (one) => one.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes]));
      const canvas = new OffscreenCanvas(3, 1).getContext("2d")!;
      canvas.fillStyle = getComputedStyle(document.body).backgroundColor;
      canvas.fillRect(0, 0, 1, 1);
      canvas.drawImage(image, 1, 1, 1, 1, 1, 0, 1, 1);
      canvas.drawImage(image, 1, image.height - 2, 1, 1, 2, 0, 1, 1);
      return [0, 1, 2].map((x) => [...canvas.getImageData(x, 0, 1, 1).data]);
    }, picture);
    console.log(
      `the page is ${own.join()}, behind the bars: ${bars.join(" and ")}`,
    );
    if (bars.some((bar) => bar.some((part, i) => Math.abs(part - own[i]) > 2)))
      throw new Error(
        `a bar does not have the page's colour (${colour} clock)`,
      );
  };

  await page.getByText("Play vs AI").first().waitFor();
  await clockMustBe("light");
  await mustStayClear("home");
  await tap(page.getByRole("button", { name: "Open menu" }));
  const inMenu = page.getByRole("dialog").getByText("Ranking");
  await inMenu.waitFor();
  await page.waitForTimeout(700); // It slides in.
  await mustStayClear("menu");
  await screenshot("0-menu");
  await tap(page.getByRole("button", { name: "Close" }));
  await inMenu.waitFor({ state: "detached" });

  await tap(page.getByRole("button", { name: "Switch to light theme" }));
  await page.getByRole("button", { name: "Switch to dark theme" }).waitFor();
  await page.waitForTimeout(1500); // The colours change slowly.
  await screenshot("0-light");
  await clockMustBe("dark");
  // The phone's own dark mode changes, with the app in front and behind the home
  // screen: Android colours the clock again.
  for (const isAway of [false, true])
    for (const isNight of [true, false]) {
      const change = () => setNightMode(isNight);
      await (isAway ? whileAway(change) : change());
      await page.waitForTimeout(1500);
      console.log(`night ${isNight}, away ${isAway}:`);
      await clockMustBe("dark");
    }
  await tap(page.getByRole("button", { name: "Switch to dark theme" }));

  await turnSideways(true);
  await page.waitForTimeout(2000);
  const isUpright = await page.evaluate(() => innerHeight > innerWidth);
  await turnSideways(false);
  await page.waitForTimeout(1000);
  if (!isUpright) throw new Error("the page turned with the phone");
  await clockMustBe("light");
  return { mustStayClear };
};
