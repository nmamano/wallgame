/** The exact boxes of a game's lowest buttons, scrolled to the page's end, at each stop of a whole local game. */
import { disconnect, startApp } from "./android-app.ts";
import { playLocalGame } from "./local-game.ts";

const app = await startApp(process.argv[2]);
const { page, touch } = app;
try {
  await playLocalGame(page, touch, async (name) => {
    const found = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.cssText =
        "position:fixed;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)";
      document.body.append(probe);
      const edge = getComputedStyle(probe).paddingBottom;
      probe.remove();
      window.scrollTo(0, document.documentElement.scrollHeight);
      const boxes = [...document.querySelectorAll("a, button, input, img, p")]
        .filter((element) => element.checkVisibility())
        .map((element) => ({
          name:
            (element.ariaLabel ?? element.textContent ?? "")
              .trim()
              .slice(0, 24) || element.tagName,
          box: element.getBoundingClientRect(),
        }))
        .filter(
          ({ box }) => box.width > 1 && box.height > 1 && box.top < innerHeight,
        )
        .sort((a, b) => b.box.bottom - a.box.bottom)
        .slice(0, 6)
        .map(
          ({ name, box }) =>
            `${name}: ${box.top.toFixed(2)}-${box.bottom.toFixed(2)} (over ${(box.bottom - innerHeight).toFixed(2)})`,
        );
      const page = document.documentElement.scrollHeight;
      window.scrollTo(0, 0);
      return { edge, innerHeight, page, dpr: devicePixelRatio, boxes };
    });
    console.log(
      name,
      `edge ${found.edge}, screen ${found.innerHeight}, page ${found.page}, dpr ${found.dpr}`,
    );
    for (const line of found.boxes) console.log("   ", line);
  });
} finally {
  await disconnect();
}
