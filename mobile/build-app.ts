/**
 * Makes the app's web files, mobile/dist, from the site's (frontend/dist): the
 * files that go into the app, the app's start script before the site's code, and
 * build.json with the build's id and the hash of every file.
 *
 *   bun mobile/build-app.ts
 *
 * The Dockerfile runs it, as our server gives these files to the app. The same
 * commit must give the same id on every machine: the deploy tests the files on
 * one and compares the id with the image's. For that, Bun must run Vite too
 * (`bun --bun run build`); with Node, one line of Vite's helper is different
 * (2026-12-26).
 *
 * APP_TEST_SERVER is the address of a server on the test computer, in place of
 * the site (mobile/test/update-server.ts).
 */
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  appContentSecurityPolicy,
  inlineScriptHashes,
} from "../server/content-security-policy.ts";
import type { AppBuild } from "../shared/contracts/app-build.ts";
import { goesIntoApp } from "./public-files.ts";

const MOBILE = import.meta.dirname;
const SITE_CODE = '<script type="module"';
const SITE_CHARSET = '<meta charset="UTF-8" />';
const SITE_VIEWPORT = 'content="width=device-width, initial-scale=1.0"';
/** The sizes of the clock and the home bar, which are 0 on the site (index.css). */
const EDGES = `<style>html:root{${["top", "right", "bottom", "left"]
  .map((side) => `--edge-${side}:env(safe-area-inset-${side})`)
  .join(";")}}</style>`;
const SERVER = process.env.APP_TEST_SERVER ?? "https://wallgame.io";

/**
 * The oldest app version that can run this build. Raise it only when the web
 * files need something that older apps do not have, and only when the new version
 * is live in that store. An app that is too old keeps its last build.
 */
export const APPS: AppBuild["apps"] = {
  ios: { oldest: "1.0", store: "https://apps.apple.com/app/id6852245648" },
  android: {
    oldest: "1.0",
    store: "https://play.google.com/store/apps/details?id=io.wallgame.app",
  },
};

const BUILD_TAG = /<meta name="wall-game-build" content="\w*">/;
const buildTag = (id: string) =>
  `<meta name="wall-game-build" content="${id}">`;

const listFiles = (folder: string): AppBuild["files"] =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== "build.json")
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .sort()
    .map((name) => ({
      name,
      hash: createHash("sha256")
        .update(readFileSync(join(folder, name)))
        .digest("hex"),
    }));

/**
 * Writes the build's id into the page and `folder`/build.json, and returns it.
 * The id changes when any file of the build does. The page holds the id, so the
 * id comes from the files with an empty one in the page.
 */
export const sealBuild = (folder: string, apps = APPS) => {
  const page = join(folder, "index.html");
  const html = readFileSync(page, "utf8");
  if (html.split(BUILD_TAG).length !== 2)
    throw new Error("index.html does not have exactly one tag for the id");
  writeFileSync(page, html.replace(BUILD_TAG, buildTag("")));
  const id = createHash("sha256")
    .update(JSON.stringify(listFiles(folder)))
    .digest("hex")
    .slice(0, 16);
  writeFileSync(page, html.replace(BUILD_TAG, buildTag(id)));
  const build: AppBuild = { id, files: listFiles(folder), apps };
  writeFileSync(join(folder, "build.json"), JSON.stringify(build));
  return id;
};

const buildApp = async () => {
  const site = join(MOBILE, "../frontend/dist");
  const dist = join(MOBILE, "dist");
  if (!existsSync(join(site, "index.html")))
    throw new Error("build the site first (frontend/dist)");
  rmSync(dist, { recursive: true, force: true });
  for (const entry of readdirSync(site, {
    recursive: true,
    withFileTypes: true,
  })) {
    const name = join(entry.parentPath, entry.name).slice(site.length + 1);
    if (
      name.endsWith(".css") &&
      readFileSync(join(site, name), "utf8").includes("safe-area-inset")
    )
      throw new Error(`${name} must use --edge-* (frontend/src/index.css)`);
    if (entry.isFile() && goesIntoApp(name))
      cpSync(join(site, name), join(dist, name));
  }
  const script = await Bun.build({
    entrypoints: [join(MOBILE, "web/app-start.ts")],
    minify: true,
  });
  writeFileSync(join(dist, "app-start.js"), await script.outputs[0].text());
  // PROBE (2af295d3), never for main: tells the test's server each touch that
  // reaches the page.
  writeFileSync(
    join(dist, "touch-log.js"),
    `let n = 0;
for (const type of ["pointerdown", "pointerup", "pointercancel", "touchstart", "touchend", "touchcancel", "click"])
  addEventListener(type, (event) => {
    const at = event.changedTouches?.[0] ?? event;
    const words = [++n, type, Math.round(at.clientX), Math.round(at.clientY), event.target?.tagName, (event.target?.textContent ?? "").slice(0, 12), "late", Math.round(performance.now() - event.timeStamp)];
    fetch("${SERVER}/touch?" + encodeURIComponent(words.join(" ")), { keepalive: true }).catch(() => {});
  }, { capture: true, passive: true });
fetch("${SERVER}/touch?" + encodeURIComponent("page starts")).catch(() => {});
`,
  );
  const page = join(dist, "index.html");
  const html = readFileSync(page, "utf8");
  for (const known of [SITE_CHARSET, SITE_VIEWPORT, SITE_CODE])
    if (html.split(known).length !== 2)
      throw new Error(`index.html does not have exactly one ${known}`);
  // The app gets the whole screen, also under the clock and the home bar; the CSS
  // keeps our buttons out from under them (frontend/src/index.css).
  const wholeScreen = SITE_VIEWPORT.replace(/"$/, ', viewport-fit=cover"');
  // Before all that it rules, and after the charset, which a browser looks for
  // only in the first 1024 bytes.
  const policy = `<meta http-equiv="Content-Security-Policy" content="${appContentSecurityPolicy(
    SERVER,
    inlineScriptHashes(html),
  )}" />`;
  writeFileSync(
    page,
    html
      .replace(SITE_CHARSET, `${SITE_CHARSET}\n    ${policy}`)
      .replace(SITE_VIEWPORT, wholeScreen)
      .replace("</head>", `${EDGES}\n  </head>`)
      .replace(
        SITE_CODE,
        // The site's code reads both tags in frontend/src/lib/site-origin.ts.
        `<meta name="wall-game-server" content="${SERVER}">
    ${buildTag("")}
    <script src="/touch-log.js"></script>
    <script type="module" src="/app-start.js"></script>
    ${SITE_CODE}`,
      ),
  );
  console.log(`the app's build is ${sealBuild(dist)}, for ${SERVER}`);
};

if (import.meta.main) await buildApp();
