/**
 * The updater's proof on the connected Android phone or emulator: good builds
 * install, with only their changed files, and after each kind of bad build the
 * app is back on the build before and plays without a server. The iPhone test
 * (ios-ui-test/UpdatesTest.swift) does the same steps, without the slow phone
 * and the builds that wait on the phone.
 *
 *   node mobile/test/updates.ts <folder for the screenshots>
 *
 * It needs an app made with APP_TEST_SERVER, make-builds.ts, and
 * update-server.ts, whose log says which build runs: each start asks for
 * /app/build.json?from=<its own id>. The page says that id itself, so this proves
 * too that the phone does not show an old page from its memory.
 */
import { closeApp, disconnect, startApp } from "./android-app.ts";
import { playLocalGame } from "./local-game.ts";

const SERVER = process.env.APP_TEST_SERVER;
const folder = process.argv[2];
if (!SERVER || !folder)
  throw new Error("usage: APP_TEST_SERVER=... node updates.ts <folder>");

/** The home page's code, and index.html, which holds the build's id. */
const CHANGED_FILES = 2;
/** Longer than appReadyTimeout, after which the phone goes back. */
const GO_BACK_MS = 100_000;

const ask = async (path: string) => (await fetch(SERVER + path)).text();
const ids = JSON.parse(await ask("/test/ids")) as Record<string, string>;
const nameOf = (id: string) =>
  Object.keys(ids).find((name) => ids[name] === id) ?? id;

const log = async () => (await ask("/test/log")).split("\n");
/** The builds that started since the server's last change, in order. */
const starts = async () =>
  (await log()).flatMap((line) => {
    const id = /\/app\/build\.json\?from=(\w+)/.exec(line)?.[1];
    return id ? [nameOf(id)] : [];
  });
const filesSent = async () =>
  (await log()).filter((line) => line.startsWith("/app/files/"));

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (
  what: string,
  isTrue: () => Promise<boolean>,
  ms = 60_000,
) => {
  const end = Date.now() + ms;
  while (!(await isTrue())) {
    if (Date.now() > end)
      throw new Error(
        `not in ${ms / 1000} s: ${what}; starts: ${(await starts()).join(" ")}`,
      );
    await sleep(500);
  }
};
const lastStart = async () => (await starts()).at(-1);
const started = Date.now();
const say = (text: string) =>
  console.log(`${Math.round((Date.now() - started) / 1000)} s  ${text}`);

let app = await startApp(folder);
const restart = async () => {
  app = await startApp(folder);
};

const plays = async (name: string) => {
  await ask("/test/use/none");
  await restart();
  await playLocalGame(app.page, app.touch, () => Promise.resolve());
  await app.screenshot(`${name}-played`);
  say(`${name}: a whole game without a server`);
};

/** The bar must not stay over the buttons of a game. */
const playsWithBarClosed = async (name: string) => {
  const bar = app.page.getByText("Update failed");
  await app.page
    .locator("button", { hasText: /^Close$/ })
    .last()
    .click();
  await bar.waitFor({ state: "detached" });
  await playLocalGame(app.page, app.touch, () => Promise.resolve());
  await app.screenshot(`${name}-played`);
  say(`${name}: the bar closes, and then a whole game`);
};

/** The builds in the phone's storage, but for the one inside the app. */
const stored = () =>
  app.page.evaluate(async () => {
    const { Capacitor } = window as unknown as {
      Capacitor: {
        nativePromise(
          plugin: string,
          method: string,
          options: object,
        ): Promise<{
          bundles: { id: string; version: string; status: string }[];
        }>;
      };
    };
    const list = await Capacitor.nativePromise("CapacitorUpdater", "list", {});
    return list.bundles.filter(({ id }) => id !== "builtin");
  });

/**
 * A build that is loaded while the study board is open waits, and the person
 * closes the app there.
 */
const loadsDuringAGame = async (name: string) => {
  await ask("/test/use/none");
  await restart();
  await app.page.goto("https://localhost/study-board");
  await app.page.locator("html[data-app-hold]").waitFor({ state: "attached" });
  await ask(`/test/use/${name}`);
  // A board that needs no server gets no refusal, so the test sends one.
  await app.page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("wall-game-update-needed", { detail: { wanted: true } }),
    ),
  );
  await until(`${name} is loaded`, async () =>
    (await stored()).some(({ version }) => version === ids[name]),
  );
  await sleep(5000);
  if ((await starts()).includes(name))
    throw new Error(`${name} started on a page that holds a board`);
};

/** A good build installs from the running one, and stays after a new start. */
const installs = async (name: string) => {
  await ask(`/test/use/${name}`);
  await restart();
  await until(`${name} runs`, async () => (await lastStart()) === name);
  const sent = await filesSent();
  if (sent.length !== CHANGED_FILES)
    throw new Error(`${name} loaded ${sent.length} files: ${sent.join(" ")}`);
  await sleep(GO_BACK_MS);
  await restart();
  await sleep(5000);
  if ((await lastStart()) !== name) throw new Error(`${name} did not stay`);
  say(`${name}: runs and stays; ${sent.length} files loaded`);
};

/**
 * The server gets another build while the app is open, by a deploy or a rollback.
 * What the person does next brings the app there, and back to the same page.
 */
const follows = async (
  name: string,
  page: string,
  act: () => Promise<unknown>,
) => {
  await ask(`/test/use/${name}`);
  await act();
  await app.page.getByText("Getting the new version...").waitFor();
  await app.screenshot(`${name}-getting`);
  await until(`${name} runs`, async () => (await lastStart()) === name);
  await until(`${page} is back`, () =>
    Promise.resolve(new URL(app.page.url()).pathname === page),
  );
  // Else the next build goes back to the one before this one.
  await until(`${name} is trusted`, async () =>
    (await stored()).some(
      ({ version, status }) => version === ids[name] && status === "success",
    ),
  );
  say(`${name}: ${page} led to it and is back`);
};
/** The site's own way to another page, without a new start. */
const goTo = (path: string) =>
  app.page.evaluate((to) => history.pushState({}, "", to), path);

const followsWhileOpen = async (before: string) => {
  await ask(`/test/use/${before}`);
  await restart();
  await goTo("/puzzles");
  const solve = app.page.getByRole("button", { name: "Solve" }).first();
  await solve.waitFor();
  await follows("open", "/puzzles", () => solve.click());
  // "Live games" asks nothing on /api: only the socket's end can tell it.
  await follows(before, "/live-games", () => goTo("/live-games"));
  await follows("open", "/game/abc", () => goTo("/game/abc"));
};

const isTooOld = async (before: string) => {
  await ask("/test/use/too-new");
  await restart();
  await goTo("/puzzles");
  await app.page.getByText("Please update the app to play online.").waitFor();
  await app.screenshot("too-new");
  if ((await filesSent()).length > 0 || (await lastStart()) !== before)
    throw new Error("an app that is too old loaded the build");
  say("too-new: not loaded, and the app says why");
  await plays("too-new");
};

/** `reports`: the bad build's own checker still runs and asks the server. */
const goesBack = async (name: string, reports: boolean, before: string) => {
  await ask(`/test/use/${name}`);
  await restart();
  if (reports)
    await until(`${name} starts`, async () => (await starts()).includes(name));
  const bar = app.page.getByText("Update failed");
  await bar.waitFor({ timeout: GO_BACK_MS });
  if ((await lastStart()) !== before) throw new Error(`not back: ${name}`);
  await app.screenshot(`${name}-back`);
  // The same bad build is never loaded again by itself.
  await ask(`/test/use/${name}`);
  await restart();
  await app.page.getByText("Update failed").waitFor();
  if ((await starts()).includes(name) || (await filesSent()).length > 0)
    throw new Error(`${name} was loaded a second time`);
  say(`${name}: the phone went back to ${before} and does not try again`);
};

try {
  await until("the store's build runs", async () => {
    return (await lastStart()) === "store";
  });
  await installs("good");
  if (!(await log()).includes("/test/secure?true"))
    throw new Error("the page does not count as secure");

  await goesBack("code-error", true, "good");
  await playsWithBarClosed("code-error");
  await goesBack("missing-file", true, "good");
  await plays("missing-file");
  await goesBack("white-page", true, "good");
  // The person's tap tries once more.
  await app.page
    .locator("button", { hasText: /^Try again$/ })
    .last()
    .click();
  await until("the tap loads the build again", async () =>
    (await starts()).includes("white-page"),
  );
  await until(
    "and the phone goes back again",
    async () => (await lastStart()) === "good",
    GO_BACK_MS,
  );
  say("white-page: Try again loads it once more, and the phone goes back");
  await plays("white-page");
  await goesBack("broken-checker", false, "good");
  await plays("broken-checker");
  await goesBack("checker-fault", true, "good");

  // Killed during the first start of a bad build, before the phone goes back.
  await ask("/test/use/killed");
  await restart();
  await until("the build starts", async () =>
    (await starts()).includes("killed"),
  );
  await closeApp();
  await restart();
  await app.page.getByText("Update failed").waitFor({ timeout: GO_BACK_MS });
  if ((await lastStart()) !== "good") throw new Error("not back after a kill");
  say(`killed: back on good; starts: ${(await starts()).join(" ")}`);
  await plays("killed");

  await ask("/test/use/wrong-hash");
  await restart();
  await until("the file is loaded", async () => (await filesSent()).length > 0);
  await sleep(20_000);
  if ((await starts()).includes("wrong-hash"))
    throw new Error("a build with a wrong hash was installed");
  say("wrong-hash: never installed");
  await plays("wrong-hash");

  // A good build on a slow phone must stay. The page's processor time is cut
  // to 1/20, also for the new build's first start.
  await ask("/test/use/none");
  await restart();
  const session = await app.page.context().newCDPSession(app.page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 20 });
  await ask("/test/use/slow");
  await app.page.reload({ timeout: 120_000 });
  await until(
    "the slow start begins",
    async () => (await starts()).includes("slow"),
    240_000,
  );
  const begin = Date.now();
  await app.page.waitForFunction(
    () => document.documentElement.dataset.firstScreen === "drawn",
    undefined,
    { timeout: 120_000 },
  );
  const seconds = ((Date.now() - begin) / 1000).toFixed(1);
  await sleep(GO_BACK_MS);
  if ((await lastStart()) !== "slow")
    throw new Error("the slow phone went back");
  say(`slow: stays; first screen ${seconds} s after the start script`);

  await loadsDuringAGame("waits");
  await restart();
  await until("waits runs", async () => (await lastStart()) === "waits");
  if ((await filesSent()).length !== CHANGED_FILES)
    throw new Error("the build that waited was loaded again");
  say("waits: not started on the study board, then started without a download");

  // The app deletes no build while the running one may still go back.
  await until("waits is trusted", async () =>
    (await stored()).some(
      ({ version, status }) => version === ids.waits && status === "success",
    ),
  );
  await loadsDuringAGame("never-started");
  await installs("repair");
  const kept = (await stored()).map(({ version }) => nameOf(version));
  if (kept.join() !== "repair") throw new Error(`stored: ${kept.join(" ")}`);
  say("never-started: deleted; the phone keeps only the repair");
  await plays("repair");

  await followsWhileOpen("repair");
  await isTooOld("open");
  say("all right");
} catch (error) {
  await app.screenshot("updates-failed");
  console.log((await log()).slice(-20).join("\n"));
  throw error;
} finally {
  await disconnect();
}
