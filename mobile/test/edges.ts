/**
 * The edges of an Android phone's screen: nothing of ours lies under the clock or
 * the home bar, the clock can be read on both themes (look at the pictures), and a
 * phone that is turned keeps the page upright. The iOS test does the same
 * (ios-ui-test/LocalGameTest.swift, testEdges).
 */
import type { Locator } from "playwright";
import type { startApp } from "./android-app.ts";
import { isUnderClock } from "../web/system-bars.ts";
import { coveredAt } from "./covered.ts";

export const checkEdges = async ({
  page,
  touch,
  screenshot,
  turnSideways,
  setNightMode,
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
  const isUnder = isUnderClock(userAgent);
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

  const clockMustBe = async (colour: "dark" | "light") => {
    if ((await hasDarkClock()) !== (colour === "dark"))
      throw new Error(`the clock is not ${colour}`);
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
  // What is behind the clock: our light page, or else the app's dark window.
  const onLight = isUnder ? "dark" : "light";
  await clockMustBe(onLight);
  // The phone's own dark mode changes: Android colours the clock again.
  for (const isNight of [true, false]) {
    await setNightMode(isNight);
    await page.waitForTimeout(1500);
    await clockMustBe(onLight);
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
