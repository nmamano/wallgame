/**
 * Makes the builds of the updater's proof (updates.ts) from mobile/dist, each in
 * its own folder of mobile/test-builds:
 *
 *   bun mobile/test/make-builds.ts
 */
import {
  cpSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { APPS, sealBuild } from "../build-app.ts";

const DIST = join(import.meta.dirname, "../dist");
const BUILDS = join(import.meta.dirname, "../test-builds");

const siteCode =
  /<script type="module" crossorigin src="\/(assets\/[^"]+)"/.exec(
    readFileSync(join(DIST, "index.html"), "utf8"),
  )?.[1];
if (!siteCode) throw new Error("index.html names no script of the site");
/** The home page's own file: the one that sets the mark for app-start.ts. */
const [homePage, ...others] = readdirSync(join(DIST, "assets"))
  .filter((name) => name.endsWith(".js"))
  .map((name) => `assets/${name}`)
  .filter((name) =>
    readFileSync(join(DIST, name), "utf8").includes("firstScreen"),
  );
if (!homePage || homePage === siteCode || others.length > 0)
  throw new Error("not exactly one page file of the home page");

const prepend = (folder: string, file: string, code: string) => {
  const path = join(folder, file);
  writeFileSync(path, code + readFileSync(path, "utf8"));
};

/** Newer than the app of these tests, which is 1.0. */
const NEWER = { oldest: "1.10", store: "https://wallgame.io/about" };

/** Each build, as its difference from a good one. */
const BUILDS_BY_NAME: Record<string, (folder: string) => void> = {
  // Its id starts with 0: read as a version, it is below the app's own (see
  // builtinMinimum in capacitor.config.ts).
  good: (at) => {
    // "Copy" and our online moves work only on a page that counts as secure. The
    // phone tests read the answer in the server's log.
    prepend(
      at,
      homePage,
      `fetch("${process.env.APP_TEST_SERVER}/test/secure?" + isSecureContext);`,
    );
    do prepend(at, homePage, "/* a new build */");
    while (!/^0[a-f]/.test(sealBuild(at)));
  },
  "code-error": (at) => prepend(at, siteCode, 'throw new Error("bad build");'),
  // Under a new name, as changed code has in a real build. With the old name the
  // iPhone shows the page from its memory, and the build is good until the next
  // start of the app (seen on 2026-12-25).
  "missing-file": (at) => {
    const path = join(at, siteCode);
    const [oldName, newName] = [basename(homePage), "index-new-name.js"];
    const code = readFileSync(path, "utf8");
    if (!code.includes(oldName)) throw new Error("who loads the home page?");
    writeFileSync(path, code.replaceAll(oldName, newName));
    rmSync(join(at, homePage));
  },
  "white-page": (at) => writeFileSync(join(at, siteCode), ""),
  "broken-checker": (at) =>
    prepend(at, "app-start.js", 'throw new Error("bad checker");'),
  // The page is fine, but the checker stops at the server's answer.
  "checker-fault": (at) => {
    const path = join(at, "app-start.js");
    const code = readFileSync(path, "utf8");
    const broken = code.replace(".ok)throw", ".ok.no.such)throw");
    if (broken === code) throw new Error("app-start.js has another form now");
    writeFileSync(path, broken);
  },
  killed: (at) => prepend(at, siteCode, 'throw new Error("killed build");'),
  "wrong-hash": (at) => prepend(at, homePage, "/* sent */"),
  slow: (at) => prepend(at, homePage, "/* for the slow phone */"),
  waits: (at) => prepend(at, homePage, "/* loaded during a game */"),
  "never-started": (at) => prepend(at, homePage, "/* loaded, then old */"),
  repair: (at) => prepend(at, homePage, "/* the repair */"),
  open: (at) => prepend(at, homePage, "/* comes while the app is open */"),
  "too-new": (at) => prepend(at, homePage, "/* needs a newer app */"),
};

rmSync(BUILDS, { recursive: true, force: true });
for (const [name, change] of Object.entries(BUILDS_BY_NAME)) {
  const folder = join(BUILDS, name);
  cpSync(DIST, folder, { recursive: true });
  change(folder);
  sealBuild(folder, name === "too-new" ? { ios: NEWER, android: NEWER } : APPS);
  // The server then sends other bytes than build.json says.
  if (name === "wrong-hash") prepend(folder, homePage, "/* changed */");
}
console.log(`the home page is ${homePage}, the site's code is ${siteCode}`);
