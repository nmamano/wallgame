/**
 * The first script of every app page, before the site's own code and apart from
 * it (mobile/build-app.ts puts it there). It keeps the app on the web build that
 * the server runs, and it decides if a new build is good (info/mobile-apps.md,
 * part 2).
 *
 * A new build must report "ready" in time, or the phone goes back to the build
 * before (capacitor.config.ts, appReadyTimeout). The updater then trusts a build
 * for ever, so "ready" needs two things: the first screen is drawn, and this
 * script runs. Only this script reports it, so a build with a broken checker,
 * which could never load its repair, always goes back.
 */

/** What we use of @capgo/capacitor-updater, over the app's own bridge. */
interface Updater {
  /** `version` is our build id; the build from the store is "builtin". */
  current: [NoOptions, { bundle: { id: string; version: string } }];
  /** The build that went back since the last call, once. */
  getFailedUpdate: [NoOptions, { bundle?: { version: string } } | null];
  notifyAppReady: [NoOptions, unknown];
  download: [
    {
      url: string;
      version: string;
      manifest: {
        file_name: string;
        file_hash: string;
        download_url: string;
      }[];
    },
    { id: string },
  ];
  /** Restarts the page in that build. */
  set: [{ id: string }, unknown];
}
type NoOptions = Record<string, never>;

/** build.json, of the server and of the app from the store (build-app.ts). */
interface Build {
  id: string;
  files: { name: string; hash: string }[];
}

declare const Capacitor: {
  nativePromise(plugin: string, method: string, options: unknown): unknown;
};
/** The server's address, set by mobile/build-app.ts. */
declare const APP_SERVER: string;

/** The build that did not start: it loads again only when the person asks. */
const FAILED_BUILD = "wall-game-app-failed-build";
/** Nobody loses a game to an update, also not a game on this phone. */
const GAME_PAGE = /^\/(game|puzzle|puzzles|solo-campaign|study-board)\//;

const updater = <M extends keyof Updater>(
  method: M,
  options: Updater[M][0],
): Promise<Updater[M][1]> =>
  Promise.resolve(
    Capacitor.nativePromise("CapacitorUpdater", method, options),
  ) as Promise<Updater[M][1]>;

const until = async (isTrue: () => boolean) => {
  while (!isTrue()) await new Promise((done) => setTimeout(done, 200));
};

/** The home page sets the mark (frontend/src/routes/index.tsx). */
const firstScreenIsDrawn = () =>
  document.documentElement.dataset.firstScreen === "drawn" &&
  Boolean(document.getElementById("root")?.innerText.trim());

/** The updater copies the files that the phone has and loads only the others. */
const load = async (build: Build) => {
  const { id } = await updater("download", {
    url: `${APP_SERVER}/app/build.json`,
    version: build.id,
    manifest: build.files.map(({ name, hash }) => ({
      file_name: name,
      file_hash: hash,
      download_url: `${APP_SERVER}/app/files/${encodeURI(name)}`,
    })),
  });
  await until(() => !GAME_PAGE.test(location.pathname));
  await updater("set", { id });
};

/** Outside the site's own page, as that page may be what is broken. */
const offerAgain = (build: Build) => {
  const bar = document.createElement("div");
  bar.style.cssText =
    "position:fixed;inset:auto 0 0;z-index:9999;display:flex;gap:12px;align-items:center;justify-content:center;padding:12px 12px calc(12px + env(safe-area-inset-bottom));background:#1e293b;color:#fff;font:16px sans-serif";
  const again = document.createElement("button");
  again.textContent = "Try again";
  again.style.cssText =
    "padding:10px 16px;border-radius:8px;background:#f97316;color:#000;font-weight:700";
  again.onclick = () => {
    bar.remove();
    localStorage.removeItem(FAILED_BUILD);
    load(build).catch(() => document.body.append(bar));
  };
  bar.append("Update failed", again);
  document.body.append(bar);
};

const check = async (own: string) => {
  const answer = await fetch(`${APP_SERVER}/app/build.json?from=${own}`, {
    cache: "no-store",
  });
  if (!answer.ok) return;
  const build = (await answer.json()) as Build;
  if (build.id === own) return;
  if (build.id === localStorage.getItem(FAILED_BUILD)) offerAgain(build);
  else await load(build);
};

const start = async () => {
  // Capacitor can send the answer to a page's first call to the page before it
  // (ionic-team/capacitor#8616). So nobody waits for the first one.
  void updater("current", {});
  const { bundle } = await updater("current", {});
  const own =
    bundle.id === "builtin"
      ? ((await (await fetch("/build.json")).json()) as Build).id
      : bundle.version;
  const failed = await updater("getFailedUpdate", {});
  if (failed?.bundle) localStorage.setItem(FAILED_BUILD, failed.bundle.version);
  // No network, or a download that stopped: the next start tries again.
  check(own).catch((error) => console.warn("no update:", error));
  await until(firstScreenIsDrawn);
  await updater("notifyAppReady", {});
};
void start();
