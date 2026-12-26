/**
 * The first script of every app page, before the site's own code and apart from
 * it (mobile/build-app.ts puts it there). It keeps the app on the web build that
 * the server runs, and it decides if a new build is good (info/mobile-apps.md,
 * part 2).
 *
 * A new build must report "ready" in time, or the phone goes back to the build
 * before (capacitor.config.ts, appReadyTimeout). The updater then trusts a build
 * for ever, so "ready" needs two things: the first screen is drawn, and this
 * script runs without a fault of its own. Only this script reports it, so a
 * build whose checker is broken, and could never load its repair, goes back. It
 * cannot see every fault: "ready" waits only ANSWER_LIMIT_MS for the server's
 * answer. So a change here ships only after the phone tests.
 */
import { isGamePage } from "./game-page.ts";

interface Bundle {
  id: string;
  /** Our build id; "builtin" has the app's own version here. */
  version: string;
  /**
   * "success" after its "ready"; "pending" from its download until then, and
   * after a return to it; "error" when it did not start.
   */
  status: string;
}

/** What we use of @capgo/capacitor-updater, over the app's own bridge. */
interface Updater {
  /** The build from the store has the id "builtin". */
  current: [NoOptions, { bundle: Bundle }];
  list: [NoOptions, { bundles: Bundle[] }];
  delete: [{ id: string }, unknown];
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

/**
 * The build on trial, from just before its start until its "ready". If another
 * build finds this note, that build did not start, and it loads again only when
 * the person asks. The note comes before the start, as the phone may need some
 * seconds to save it, and a person soon closes an app that went back.
 */
const BUILD_ON_TRIAL = "wall-game-app-build-on-trial";

/**
 * A phone draws the first screen before the server's answer, and only the answer
 * shows some faults of this script. A longer wait gives the person more time to
 * close the app before "ready", and then a good build goes back.
 */
const ANSWER_LIMIT_MS = 3000;

/**
 * How long a new build waits for the "ready" of the running one, which may be
 * broken and never report it. The slow start in capacitor.config.ts took 4.9 s.
 */
const READY_LIMIT_MS = 15_000;

/** The network, the server or the phone failed, and not this script. */
class NotNow extends Error {}
const outside = <T>(work: Promise<T>): Promise<T> =>
  work.catch((cause: unknown) => {
    throw new NotNow("no update now", { cause });
  });

const updater = <M extends keyof Updater>(
  method: M,
  options: Updater[M][0],
): Promise<Updater[M][1]> =>
  outside(
    Promise.resolve(
      Capacitor.nativePromise("CapacitorUpdater", method, options),
    ) as Promise<Updater[M][1]>,
  );

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const until = async (isTrue: () => boolean) => {
  while (!isTrue()) await sleep(200);
};

/** The home page sets the mark (frontend/src/routes/index.tsx). */
const firstScreenIsDrawn = () =>
  document.documentElement.dataset.firstScreen === "drawn" &&
  Boolean(document.getElementById("root")?.innerText.trim());

/** The updater copies the files that the phone has and loads only the others. */
const download = (build: Build) =>
  updater("download", {
    url: `${APP_SERVER}/app/build.json`,
    version: build.id,
    manifest: build.files.map(({ name, hash }) => ({
      file_name: name,
      file_hash: hash,
      download_url: `${APP_SERVER}/app/files/${encodeURI(name)}`,
    })),
  });

/**
 * When the person closes the app at the wrong moment, the updater keeps builds
 * for ever, with all their files: one that was loaded in a game and never
 * started, or one that failed. If the first kind is the wanted build, it starts
 * now; the others go. But not before the running build is trusted, as one of
 * them may be the build to go back to.
 */
const alreadyLoaded = async (build: Build, running: Bundle) => {
  const { bundles } = await updater("list", {});
  const loaded = bundles.find(
    ({ id, version, status }) =>
      status === "pending" && version === build.id && id !== running.id,
  );
  if (running.status === "success")
    for (const { id, status } of bundles)
      if (
        (status === "pending" || status === "error") &&
        id !== running.id &&
        id !== loaded?.id
      )
        // The updater may refuse. That must not stop the update.
        await updater("delete", { id }).catch(console.warn);
  return loaded;
};

const load = async (build: Build, ready: Promise<unknown>) => {
  const { bundle: running } = await updater("current", {});
  const { id } =
    (await alreadyLoaded(build, running)) ?? (await download(build));
  // The updater goes back to the last build that reported "ready". A build that
  // it went back to must report it again, or the next one goes back to the
  // build from the store.
  if (running.status !== "success")
    await Promise.race([ready, sleep(READY_LIMIT_MS)]);
  // Nobody loses a game to an update, also not a game on this phone.
  await until(() => !isGamePage(location.pathname));
  localStorage.setItem(BUILD_ON_TRIAL, build.id);
  await updater("set", { id });
};

/** Outside the site's own page, as that page may be what is broken. */
const offerAgain = (build: Build, ready: Promise<unknown>) => {
  const bar = document.createElement("div");
  bar.style.cssText =
    "position:fixed;inset:auto 0 0;z-index:9999;display:flex;gap:12px;align-items:center;justify-content:center;padding:12px 12px calc(12px + env(safe-area-inset-bottom));background:#1e293b;color:#fff;font:16px sans-serif";
  const again = document.createElement("button");
  again.textContent = "Try again";
  again.style.cssText =
    "padding:10px 16px;border-radius:8px;background:#f97316;color:#000;font-weight:700";
  // The bar covers the buttons of a game.
  const close = document.createElement("button");
  close.textContent = "Close";
  close.style.cssText = "padding:10px 16px";
  close.onclick = () => bar.remove();
  again.onclick = () => {
    bar.remove();
    load(build, ready).catch(() => document.body.append(bar));
  };
  bar.append("Update failed", again, close);
  document.body.append(bar);
};

/** The build that the server runs, if it is not the running one. */
const findUpdate = async (own: string) => {
  const answer = await outside(
    fetch(`${APP_SERVER}/app/build.json?from=${own}`, { cache: "no-store" }),
  );
  if (!answer.ok) return;
  const build = await outside(answer.json() as Promise<Partial<Build> | null>);
  // Not our server's answer, for example the login page of a hotel's network.
  if (!build?.id || !build.files) return;
  const { id, files } = build;
  if (id === own) return;
  const failedBefore = id === localStorage.getItem(BUILD_ON_TRIAL);
  return { build: { id, files }, failedBefore };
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
  // The note is lost if the person closes the app at once in the bad build.
  const failed = await updater("getFailedUpdate", {});
  if (failed?.bundle)
    localStorage.setItem(BUILD_ON_TRIAL, failed.bundle.version);
  let fault: unknown;
  const search = findUpdate(own).catch((error: unknown) => {
    console.warn(error);
    // After a NotNow, the next start tries again.
    if (!(error instanceof NotNow)) fault = error;
  });
  const reportReady = async () => {
    await until(firstScreenIsDrawn);
    await Promise.race([search, sleep(ANSWER_LIMIT_MS)]);
    if (fault) return;
    await updater("notifyAppReady", {});
    if (localStorage.getItem(BUILD_ON_TRIAL) === own)
      localStorage.removeItem(BUILD_ON_TRIAL);
  };
  const ready = reportReady().catch(console.warn);
  const update = await search;
  if (update?.failedBefore) offerAgain(update.build, ready);
  else if (update) await load(update.build, ready).catch(console.warn);
};
void start();
