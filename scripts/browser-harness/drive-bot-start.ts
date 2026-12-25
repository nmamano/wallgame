/**
 * Drives the built / and /play through every state of the bot cards, and
 * starts games from them (board task e17c1cb7). The unit tests cover the rule
 * (lib/bot-offers.ts) and each state's markup; this covers what needs a
 * browser: the request that a tap sends, a double tap, the layout while the
 * bots load, saved settings, and the page widths.
 *
 * Run it:
 *   bun run harness:bots [folder for screenshots]
 *
 * That script is `bun run build && <this file>`. The chain matters: driving a
 * stale `dist` measures the previous commit and reads exactly like a defect.
 */

import { chromium, type Page } from "playwright";
import { loggedIn, loggedOut, startStubServer } from "./stub-server";
import { PREFERENCE_GENERATION } from "../../frontend/src/lib/preference-reset";
import type {
  ListedBot,
  RecommendedBotEntry,
} from "../../shared/contracts/custom-bot-protocol";

const shots = process.argv[2];
const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 360, height: 740 };
const COMPUTER = { width: 1280, height: 800 };
const SAVED_SETUP_KEY = "wall-game-default-config";

const bot = (
  name: string,
  color: string,
  catStyle: string,
  isOfficial = true,
): ListedBot => ({
  id: `client:${name}`,
  clientId: "client",
  botId: name,
  name,
  isOfficial,
  isAnalysisBot: false,
  placement: "opponent",
  appearance: { color, catStyle },
  variants: {},
});
const EASY = bot("Easy Bot", "green", "easy");
const LADDER = [
  EASY,
  bot("Normal Bot", "pink", "normal"),
  bot("Superhuman Bot", "purple", "superhuman"),
];
const RUTHLESS = bot("Ruthless Bot", "", "ruthless");
const FITS = bot("Somebody's Bot", "blue", "", false);
const OWN_SIZE = bot("Tiny Board Bot", "blue", "", false);
const at = (b: ListedBot, size: number): RecommendedBotEntry => ({
  bot: b,
  boardWidth: size,
  boardHeight: size,
});
const CLASSIC_9x7 = {
  timeControl: { initialSeconds: 180, incrementSeconds: 2, preset: "blitz" },
  rated: false,
  variant: "classic",
  randomStart: false,
  boardWidth: 9,
  boardHeight: 7,
  variantConfig: {},
};

let failures = 0;
const check = (what: string, ok: boolean, seen?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "BAD "} ${what}`, ok ? "" : (seen ?? ""));
};

const browser = await chromium.launch({
  executablePath: Bun.which("google-chrome") ?? undefined,
});

interface Scenario {
  path: "/" | "/play" | "/?embedded=1" | "/play?embedded=1";
  size?: { width: number; height: number };
  theme?: "light" | "dark";
  bots?: ListedBot[];
  /** Without it, each of `bots` at 8x8. */
  recommended?: RecommendedBotEntry[];
  away?: boolean;
  /** Milliseconds that every API answer takes. */
  latencyMs?: number;
  /** The bot list answers only after this. */
  holdBots?: Promise<void>;
  refuseStart?: boolean;
  /** A guest's saved setup, in this browser. */
  saved?: object;
  /** An account whose saved setup is Classic, 9 wide and 7 high. */
  member?: boolean;
}

let port = 5180;
const visit = async (
  scenario: Scenario,
  drive: (page: Page, starts: () => unknown[]) => Promise<void>,
) => {
  const bots = scenario.bots ?? LADDER;
  const officialBots = scenario.away ? "away" : "online";
  const starts: unknown[] = [];
  const stub = startStubServer({
    port: port++,
    latencyMs: scenario.latencyMs,
    routes: {
      "/api/me": scenario.member ? loggedIn : loggedOut,
      "/api/settings": () => ({
        boardTheme: "default",
        pawnColor: "cyan",
        pawnSettings: [],
        displayName: "nil",
        capitalizedDisplayName: "Nil",
        hasChosenDisplayName: true,
        defaultVariant: "classic",
        defaultTimeControl: "blitz",
        defaultRatedStatus: true,
        variantSettings: [
          {
            variant: "classic",
            default_parameters: {
              boardWidth: 9,
              boardHeight: 7,
              randomStart: false,
            },
          },
        ],
      }),
      "/api/bots": async () => {
        await scenario.holdBots;
        return { bots, officialBots };
      },
      "/api/bots/recommended": () => ({
        bots: scenario.recommended ?? bots.map((b) => at(b, 8)),
        officialBots,
      }),
      "/api/bots/play": async (req) => {
        starts.push(await req.json());
        return scenario.refuseStart
          ? Response.json(
              { error: "Bot not found or not connected" },
              { status: 404 },
            )
          : {
              gameId: "stubgame",
              token: "t",
              socketToken: "s",
              role: "host",
              playerId: 1,
            };
      },
      "/api/games/matchmaking": () => ({ games: [] }),
    },
  });
  const context = await browser.newContext({
    viewport: scenario.size ?? COMPUTER,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  await context.addInitScript(
    ([key, saved, theme, generation]) => {
      if (saved && !localStorage.getItem(key)) localStorage.setItem(key, saved);
      if (theme) localStorage.setItem("wall-game-theme", theme);
      // The current one, so that main.tsx does not clear the saved setup.
      localStorage.setItem("wall-game-preference-generation", generation);
    },
    [
      SAVED_SETUP_KEY,
      scenario.saved ? JSON.stringify(scenario.saved) : "",
      scenario.theme ?? "",
      String(PREFERENCE_GENERATION),
    ],
  );
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(stub.url + scenario.path);
    await drive(page, () => starts);
    check("  no script error", errors.length === 0, errors);
  } catch (error) {
    check("  the drive ended", false, error);
  } finally {
    await context.close();
    void stub.stop();
  }
};

const card = (page: Page, name: string) =>
  page.getByRole("button", { name: `Play ${name}`, exact: true });
const row = (page: Page, name: string, size: string) =>
  page.getByRole("button", { name: `Play ${name} ${size}`, exact: true });
const options = (page: Page) =>
  page.getByRole("button", { name: /^Game options/ });
const settled = async (page: Page) => {
  await page.waitForFunction(() =>
    [...document.images].every((i) => i.complete && i.naturalWidth > 0),
  );
  await page.waitForTimeout(400);
};
const shoot = async (page: Page, name: string) => {
  if (!shots) return;
  await settled(page);
  await page.screenshot({ path: `${shots}/${name}.png` });
};
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

const runs: (() => Promise<void>)[] = [
  async () => {
    console.log("\n# / : two taps on Easy Bot, with another setup saved");
    await visit(
      { path: "/", size: PHONE, saved: CLASSIC_9x7, latencyMs: 300 },
      async (page, starts) => {
        await card(page, "Easy Bot").dblclick();
        await page.waitForTimeout(100);
        check(
          "every card is disabled while the game starts",
          await card(page, "Normal Bot").isDisabled(),
        );
        await page.waitForURL("**/game/stubgame");
        const [first] = starts() as { botId: string; config: object }[];
        check("one game", starts().length === 1, starts());
        check(
          "Easy Bot, Standard, Random Start, 8x8",
          first?.botId === EASY.id &&
            Bun.deepEquals(first.config, {
              variant: "standard",
              randomStart: true,
              boardWidth: 8,
              boardHeight: 8,
            }),
          first,
        );
        const saved = await page.evaluate(
          (key) => localStorage.getItem(key),
          SAVED_SETUP_KEY,
        );
        check(
          "the saved setup did not change",
          saved === JSON.stringify(CLASSIC_9x7),
          saved,
        );
      },
    );
  },
  async () => {
    for (const path of ["/", "/play"] as const)
      for (const size of [PHONE, COMPUTER]) {
        const botsMayCome = Promise.withResolvers<void>();
        const holdBots = botsMayCome.promise;
        await visit({ path, size, holdBots }, async (page) => {
          console.log(`\n# ${path} ${size.width}px: nothing moves on load`);
          const below =
            path === "/"
              ? page.locator("section").getByRole("link", { name: "Puzzles" })
              : options(page);
          await below.waitFor();
          await page.evaluate(() => document.fonts.ready);
          const before = await below.boundingBox();
          check(
            "  the bots were still loading",
            (await card(page, "Easy Bot").count()) === 0,
          );
          botsMayCome.resolve();
          await card(page, "Easy Bot").waitFor();
          await settled(page);
          const after = await below.boundingBox();
          check(
            "  what is below the cards stays in its place",
            before?.y === after?.y,
            [before?.y, after?.y],
          );
        });
      }
  },
  async () => {
    console.log("\n# / : the server refuses the start");
    await visit(
      { path: "/", size: PHONE, refuseStart: true },
      async (page, starts) => {
        await card(page, "Normal Bot").click();
        await page.getByRole("alert").waitFor();
        check(
          "the error shows",
          (await page.getByRole("alert").innerText()).includes("not connected"),
        );
        await shoot(page, "home-390-start-error");
        check(
          "the focus is still on the bot",
          await card(page, "Normal Bot").evaluate(
            (el) => el === document.activeElement,
          ),
        );
        await card(page, "Normal Bot").click();
        await page.waitForTimeout(300);
        check("a new try is possible", starts().length === 2);
      },
    );
    await visit({ path: "/play", refuseStart: true }, async (page) => {
      await card(page, "Easy Bot").click();
      await page.getByRole("alert").waitFor();
      await options(page).click();
      await page.getByLabel("Random Start", { exact: true }).click();
      await card(page, "Easy Bot").waitFor();
      check(
        "/play: the error goes when the options change",
        (await page.getByRole("alert").count()) === 0,
      );
    });
  },
  async () => {
    console.log("\n# the official bots are away");
    await visit({ path: "/", size: PHONE, away: true, bots: [] }, async (p) => {
      await p.getByText("The bots are down for maintenance.").waitFor();
      for (const name of ["Puzzles", "Find Others", "Invite Friend"])
        check(
          `/ still has ${name}`,
          await p.locator("section").getByRole("link", { name }).isVisible(),
        );
      await shoot(p, "home-390-bots-away");
    });
    await visit({ path: "/play", away: true, bots: [FITS] }, async (page) => {
      await page.getByText("The bots are down for maintenance.").waitFor();
      check(
        "a custom bot stays",
        await row(page, FITS.name, "8×8").isVisible(),
      );
    });
  },
  async () => {
    console.log("\n# /play : unofficial bots");
    await visit(
      {
        path: "/play",
        size: PHONE,
        bots: [...LADDER, FITS],
        recommended: [...LADDER.map((b) => at(b, 8)), at(OWN_SIZE, 6)],
      },
      async (page, starts) => {
        await row(page, FITS.name, "8×8").waitFor();
        await shoot(page, "play-390-unofficial");
        await row(page, OWN_SIZE.name, "6×6").click();
        await page.waitForURL("**/game/stubgame");
        const [first] = starts() as {
          botId: string;
          config: { boardWidth: number; boardHeight: number };
        }[];
        check(
          "the bot of another size starts, at its own size",
          first?.botId === OWN_SIZE.id &&
            first.config.boardWidth === 6 &&
            first.config.boardHeight === 6,
          first,
        );
      },
    );
    console.log("\n# /play : official bots at their recommended sizes");
    await visit(
      {
        path: "/play",
        size: PHONE,
        saved: {
          ...CLASSIC_9x7,
          variant: "animal-cycle",
          boardWidth: 8,
          boardHeight: 8,
        },
        bots: [RUTHLESS],
        recommended: [at(RUTHLESS, 7), at(RUTHLESS, 9)],
      },
      async (page, starts) => {
        await card(page, "Ruthless Bot").waitFor();
        await row(page, "Ruthless Bot", "9×9").waitFor();
        await shoot(page, "play-390-animal-cycle");
        await row(page, "Ruthless Bot", "7×7").click();
        await page.waitForURL("**/game/stubgame");
        const [first] = starts() as { config: object }[];
        check(
          "Animal Cycle: the card's bot also starts at a recommended size",
          Bun.deepEquals(first?.config, {
            variant: "animal-cycle",
            randomStart: false,
            boardWidth: 7,
            boardHeight: 7,
          }),
          first,
        );
      },
    );
    await visit(
      {
        path: "/play",
        size: PHONE,
        saved: {
          ...CLASSIC_9x7,
          variant: "standard",
          randomStart: true,
          boardHeight: 9,
        },
      },
      async (page) => {
        await card(page, "Easy Bot").waitFor();
        await row(page, "Superhuman Bot", "8×8").waitFor();
        check("Standard 9x9: the cards, and a row for each at 8x8", true);
        await shoot(page, "play-390-standard-9x9");
      },
    );
    await visit({ path: "/play", bots: [FITS] }, async (page) => {
      await page.getByText("No official bot is available").waitFor();
      check("no official bot: the custom bot stays", true);
      await shoot(page, "play-1280-no-official-bot");
    });
  },
  async () => {
    console.log("\n# /play : a guest's saved setup");
    await visit(
      { path: "/play", size: PHONE, saved: CLASSIC_9x7 },
      async (page, starts) => {
        await card(page, "Easy Bot").waitFor();
        const text = await options(page).innerText();
        check(
          "the closed toggle shows it",
          text.includes("Classic · 7×9"),
          text,
        );
        await options(page).press("Enter");
        check(
          "Time Control and Rated are gone, Variant is there",
          (await page.getByText("Time Control").count()) === 0 &&
            (await page.getByText("Rated").count()) === 0 &&
            (await page.getByLabel("Variant").isVisible()),
        );
        await card(page, "Easy Bot").click();
        await page.waitForURL("**/game/stubgame");
        const [first] = starts() as { config: object }[];
        check(
          "the game has it",
          Bun.deepEquals(first?.config, {
            variant: "classic",
            randomStart: false,
            boardWidth: 9,
            boardHeight: 7,
          }),
          first,
        );
      },
    );
    console.log("\n# a member opens /play directly");
    await visit({ path: "/play", member: true }, async (page, starts) => {
      await card(page, "Easy Bot").click();
      await page.waitForURL("**/game/stubgame");
      const [first] = starts() as {
        config: { variant: string };
        hostAppearance: { pawnColor: string };
      }[];
      check(
        "the account's setup and colour",
        first?.config.variant === "classic" &&
          first.hostAppearance.pawnColor === "cyan",
        first,
      );
    });
  },
  async () => {
    console.log("\n# embedded, and the other tabs");
    await visit({ path: "/play?embedded=1", size: PHONE }, async (page) => {
      await card(page, "Easy Bot").click();
      await page.waitForURL("**/game/stubgame");
      check("a game starts in a portal frame", true);
    });
    await visit({ path: "/play" }, async (page) => {
      await card(page, "Easy Bot").waitFor();
      for (const tab of ["Find Others", "Invite Friend", "Play Locally"]) {
        await page.getByRole("button", { name: tab, exact: true }).click();
        const there = await Promise.all(
          ["Variant", "Random Start", "Time Control", "Rated"].map((label) =>
            page.getByLabel(label, { exact: true }).isVisible(),
          ),
        );
        check(`${tab} keeps its settings`, there.every(Boolean), there);
        check(
          `${tab} has no cards and no toggle`,
          (await card(page, "Easy Bot").count()) === 0 &&
            (await options(page).count()) === 0,
        );
      }
    });
  },
  async () => {
    console.log("\n# widths and themes");
    for (const size of [SMALL_PHONE, PHONE, COMPUTER])
      for (const theme of ["dark", "light"] as const)
        for (const path of ["/", "/play"] as const)
          await visit({ path, size, theme }, async (page) => {
            const name = `${path === "/" ? "home" : "play"}-${size.width}-${theme}`;
            await card(page, "Superhuman Bot").waitFor();
            await settled(page);
            await shoot(page, name);
            if (path === "/play") {
              await options(page).click();
              await shoot(page, `${name}-options`);
            }
            check(
              `${name}: no sideways scroll`,
              (await sideways(page)) <= 0,
              await sideways(page),
            );
            const outside = await page.evaluate(() =>
              [...document.querySelectorAll("button, section a")]
                .filter((el) => el.scrollWidth > el.clientWidth + 1)
                .map((el) => (el as HTMLElement).innerText),
            );
            check(`${name}: every label fits`, outside.length === 0, outside);
          });
  },
];
await Promise.all(runs.slice(0, 4).map((run) => run()));
await Promise.all(runs.slice(4).map((run) => run()));

await browser.close();
console.log(failures === 0 ? "\nall ok" : `\n${failures} BAD`);
process.exit(failures === 0 ? 0 : 1);
