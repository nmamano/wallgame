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
import {
  UPDATE_NEEDED_EVENT,
  type AppBuild,
  type AppSystem,
  type UpdateNeededDetail,
} from "../../shared/contracts/app-build.ts";
import { followTheme } from "./system-bars.ts";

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
  /** `native` is the app's own version, as the store shows it. */
  current: [NoOptions, { bundle: Bundle; native: string }];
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

declare const Capacitor: {
  getPlatform(): AppSystem;
  nativePromise(plugin: string, method: string, options: unknown): unknown;
};

/** mobile/build-app.ts writes both; the site's code reads the same two. */
const tag = (name: string) =>
  document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)!.content;
const SERVER = tag("wall-game-server");
const OWN_BUILD = tag("wall-game-build");

/**
 * The build on trial, from just before its start until its "ready". If another
 * build finds this note, that build did not start, and it loads again only when
 * the person asks. The note comes before the start, as the phone may need some
 * seconds to save it, and a person soon closes an app that went back.
 */
const BUILD_ON_TRIAL = "wall-game-app-build-on-trial";
/** The last build that did not start and that the server knows about. */
const REPORTED_BUILD = "wall-game-app-reported-build";
/** The page to open again after a restart, as a ReturnNote. */
const RETURN_TO = "wall-game-app-return-to";
interface ReturnNote {
  page: string;
  /** The build that restarts. Any other one drops the note. */
  build: string;
  time: number;
}
/** Later, the person is no longer waiting for that page. */
const RETURN_LIMIT_MS = 5 * 60_000;

/**
 * A phone draws the first screen before the server's answer, and only the answer
 * shows some faults of this script. A person who closes the app before "ready"
 * costs nothing: the next start runs the same build again.
 */
const ANSWER_LIMIT_MS = 3000;

/** Then there is no answer, and the person must see it. */
const NO_ANSWER_MS = 20_000;

/** The least time from one question to the server to the next one. */
const LOOK_EVERY_MS = 10_000;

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

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const until = async (isTrue: () => boolean) => {
  while (!isTrue()) await sleep(200);
};

/** The home page sets the mark (frontend/src/routes/index.tsx). */
const firstScreenIsDrawn = () =>
  document.documentElement.dataset.firstScreen === "drawn" &&
  Boolean(document.getElementById("root")?.innerText.trim());

/** The page sets the mark (frontend/src/lib/app-update.ts). */
const holdsAGame = () => "appHold" in document.documentElement.dataset;

/** Outside the site's own page, as that page may be what is broken. */
const bar = document.createElement("div");
const showBar = (text: string, buttons: Record<string, () => void> = {}) => {
  bar.id = "wall-game-app-bar";
  // Sticky and not fixed: at the end of the page it takes its own height, so a
  // player can scroll each button of the page out from under it.
  bar.style.cssText =
    "position:sticky;bottom:0;z-index:9999;display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:center;padding:12px 12px calc(12px + env(safe-area-inset-bottom));background:#1e293b;color:#fff;font:16px system-ui,sans-serif";
  // The bar covers the buttons of a game, so it waits like the restart.
  const style = document.createElement("style");
  style.textContent = `html[data-app-hold] #${bar.id}{display:none!important}`;
  const items = Object.entries(buttons).map(([label, onTap], index) => {
    const button = document.createElement("button");
    button.textContent = label;
    button.style.cssText =
      index === 0
        ? "padding:10px 16px;border-radius:8px;background:#f97316;color:#000;font-weight:700"
        : "padding:10px 16px";
    button.onclick = onTap;
    return button;
  });
  bar.replaceChildren(style, text, ...items);
  document.body.append(bar);
};
const closeBar = () => bar.remove();

/** "1.10" is newer than "1.9". */
const isOlder = (version: string, other: string) => {
  const [a, b] = [version, other].map((text) => text.split(".").map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
};

/** Empty when the updater did not tell it. */
let appVersion = "";
let lastLook = -Infinity;

/** What the server runs, and what that means for this app. */
const look = async () => {
  await sleep(Math.max(0, lastLook + LOOK_EVERY_MS - Date.now()));
  lastLook = Date.now();
  const system = Capacitor.getPlatform();
  const onTrial = localStorage.getItem(BUILD_ON_TRIAL);
  const failed =
    onTrial === OWN_BUILD || onTrial === localStorage.getItem(REPORTED_BUILD)
      ? null
      : onTrial;
  const question = new URLSearchParams({
    from: OWN_BUILD,
    system,
    app: appVersion,
    ...(failed && { failed }),
  });
  // One limit for the whole answer: it can start and then never end.
  const noAnswer = sleep(NO_ANSWER_MS).then(() =>
    Promise.reject(new Error("no answer")),
  );
  const inTime = <T>(work: Promise<T>) =>
    outside(Promise.race([work, noAnswer]));
  const answer = await inTime(
    fetch(`${SERVER}/app/build.json?${question}`, { cache: "no-store" }),
  );
  if (!answer.ok) throw new NotNow(`build.json: status ${answer.status}`);
  const build = await inTime(
    answer.json() as Promise<Partial<AppBuild> | null>,
  );
  if (!build?.id || !build.files || !build.apps)
    // For example the login page of a hotel's network.
    throw new NotNow("build.json: not our server's answer");
  if (failed) localStorage.setItem(REPORTED_BUILD, failed);
  const { id, files, apps } = build;
  const { oldest, store } = apps[system];
  return {
    build: { id, files },
    isOwn: id === OWN_BUILD,
    failedBefore: id === onTrial,
    /** Where to get a newer app, when this one is too old for the build. */
    store: appVersion && isOlder(appVersion, oldest) ? store : undefined,
  };
};
type Look = Awaited<ReturnType<typeof look>>;

/** The updater copies the files that the phone has and loads only the others. */
const download = (build: Look["build"]) =>
  updater("download", {
    url: `${SERVER}/app/build.json`,
    version: build.id,
    manifest: build.files.map(({ name, hash }) => ({
      file_name: name,
      file_hash: hash,
      download_url: `${SERVER}/app/files/${hash}/${encodeURI(name)}`,
    })),
  });

/**
 * When the person closes the app at the wrong moment, the updater keeps builds
 * for ever, with all their files: one that was loaded in a game and never
 * started, or one that failed. If the first kind is the wanted build, it starts
 * now; the others go. But not before the running build is trusted, as one of
 * them may be the build to go back to.
 */
const alreadyLoaded = async (build: Look["build"], running: Bundle) => {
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

const load = async (build: Look["build"], ready: Promise<unknown>) => {
  const { bundle: running } = await updater("current", {});
  const { id } =
    (await alreadyLoaded(build, running)) ?? (await download(build));
  // The updater goes back to the last build that reported "ready". A build that
  // it went back to must report it again, or the next one goes back to the
  // build from the store.
  if (running.status !== "success")
    await Promise.race([ready, sleep(READY_LIMIT_MS)]);
  // Nobody loses a game to an update, also not a game on this phone.
  await until(() => !holdsAGame());
  const page = location.pathname + location.search + location.hash;
  const note: ReturnNote = { page, build: build.id, time: Date.now() };
  localStorage.setItem(RETURN_TO, JSON.stringify(note));
  localStorage.setItem(BUILD_ON_TRIAL, build.id);
  await updater("set", { id }).catch((error: unknown) => {
    // It never ran, so it did not fail.
    localStorage.removeItem(BUILD_ON_TRIAL);
    localStorage.removeItem(RETURN_TO);
    throw error;
  });
};

/**
 * Only the home page proves that a build is good, so a restart opens that one.
 * This opens the page from before, an invite's game for example. Not when the
 * person has gone on by then.
 */
const goBackToPage = (saved: string | null, isTouched: boolean) => {
  if (!saved || isTouched || location.pathname !== "/") return;
  const { page, build, time } = JSON.parse(saved) as ReturnNote;
  const isFresh = Date.now() - time < RETURN_LIMIT_MS;
  if (build === OWN_BUILD && isFresh && page !== "/") location.replace(page);
};

const start = () => {
  /** The server refused this build, since the last update began. */
  let isRefused = false;
  /** And the person must see what happens. */
  let isWanted = false;
  /** They tapped "Try again", maybe while an update for the page was running. */
  let isAskedAgain = false;
  let isUpdating = false;
  let isOffered = false;
  let showWaiting = () => showBar("Getting the new version...");

  const update = async (firstLook: Promise<Look>) => {
    isUpdating = true;
    const failedBar = () =>
      showBar("Update failed", {
        "Try again": () => {
          isRefused = isWanted = isAskedAgain = true;
          showWaiting();
          if (!isUpdating) void update(look());
        },
        Close: closeBar,
      });
    let showEnd: (() => void) | undefined;
    // A deploy in the middle can spoil one try: the server refuses, and then
    // has another build or no such file.
    for (const isLastTry of [false, true]) {
      try {
        const found = await (isLastTry ? look() : firstLook);
        const { build, isOwn, failedBefore, store } = found;
        if (isOwn && isRefused)
          throw new NotNow("the server refuses its own build");
        if (isOwn) break;
        if (store) {
          showWaiting = () =>
            showBar("Please update the app to play online.", {
              "Open the store": () => window.open(store, "_blank"),
              Close: closeBar,
            });
          showEnd = isWanted ? showWaiting : undefined;
          break;
        }
        if (failedBefore && !isAskedAgain) {
          // Offered once by itself, and then only to a person who is waiting.
          if (isWanted || !isOffered) showEnd = failedBar;
          isOffered = true;
          break;
        }
        await load(build, ready);
        return; // The page restarts now.
      } catch (error) {
        console.warn(error);
        if (isWanted) showEnd = failedBar;
        if (!isRefused) break;
      }
    }
    showEnd?.();
    isUpdating = isRefused = isWanted = isAskedAgain = false;
  };

  window.addEventListener(UPDATE_NEEDED_EVENT, (event) => {
    const { wanted } = (event as CustomEvent<UpdateNeededDetail>).detail;
    isRefused = true;
    if (wanted) {
      isWanted = true;
      showWaiting();
    }
    if (!isUpdating) void update(look());
  });

  let isTouched = false;
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, () => (isTouched = true), { capture: true });

  let returnNote: string | null = null;
  const prepare = async () => {
    // Before load() can write the next one.
    returnNote = localStorage.getItem(RETURN_TO);
    localStorage.removeItem(RETURN_TO);
    // Capacitor can send the answer to a page's first call to the page before it
    // (ionic-team/capacitor#8616). So nobody waits for the first one.
    updater("current", {}).catch(() => undefined);
    appVersion = (await updater("current", {})).native;
    // The note is lost if the person closes the app at once in the bad build.
    const failed = await updater("getFailedUpdate", {});
    if (failed?.bundle)
      localStorage.setItem(BUILD_ON_TRIAL, failed.bundle.version);
  };
  const firstLook = prepare().then(look);

  const reportReady = async () => {
    const isFault = firstLook.then(
      () => false,
      (error: unknown) => !(error instanceof NotNow),
    );
    await until(firstScreenIsDrawn);
    if (await Promise.race([isFault, sleep(ANSWER_LIMIT_MS)])) return;
    await updater("notifyAppReady", {});
    if (localStorage.getItem(BUILD_ON_TRIAL) === OWN_BUILD)
      localStorage.removeItem(BUILD_ON_TRIAL);
    goBackToPage(returnNote, isTouched);
  };
  const ready = reportReady().catch(console.warn);
  void update(firstLook);
};
start();
// After it: a fault here must not stop the updates.
followTheme();
