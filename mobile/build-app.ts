/**
 * Makes the app's web files, mobile/dist, from the site's (frontend/dist): the
 * same files, the server's address and the app's start script before the site's
 * code, and build.json with the build's id and the hash of every file.
 *
 *   bun mobile/build-app.ts
 *
 * APP_TEST_SERVER is the address of a server on the test computer, in place of
 * the site (mobile/test/update-server.ts).
 */
import { createHash } from "node:crypto";
import {
  cpSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const MOBILE = import.meta.dirname;
const SITE_CODE = '<script type="module"';
const SERVER = process.env.APP_TEST_SERVER ?? "https://wallgame.io";

/**
 * Writes `folder`/build.json and returns the build's id, which changes when any
 * file of the build does.
 */
export const writeBuildFile = (folder: string) => {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== "build.json")
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .sort()
    .map((name) => ({
      name,
      hash: createHash("sha256")
        .update(readFileSync(join(folder, name)))
        .digest("hex"),
    }));
  const id = createHash("sha256")
    .update(JSON.stringify(files))
    .digest("hex")
    .slice(0, 16);
  writeFileSync(join(folder, "build.json"), JSON.stringify({ id, files }));
  return id;
};

const buildApp = async () => {
  const dist = join(MOBILE, "dist");
  rmSync(dist, { recursive: true, force: true });
  cpSync(join(MOBILE, "../frontend/dist"), dist, { recursive: true });
  const script = await Bun.build({
    entrypoints: [join(MOBILE, "web/app-start.ts")],
    minify: true,
    define: { APP_SERVER: JSON.stringify(SERVER) },
  });
  writeFileSync(join(dist, "app-start.js"), await script.outputs[0].text());
  const page = join(dist, "index.html");
  const html = readFileSync(page, "utf8");
  if (html.split(SITE_CODE).length !== 2)
    throw new Error("index.html does not have exactly one script of the site");
  writeFileSync(
    page,
    html.replace(
      SITE_CODE,
      // The site's code reads the address in frontend/src/lib/site-origin.ts.
      `<meta name="wall-game-server" content="${SERVER}">
    <script type="module" src="/app-start.js"></script>
    ${SITE_CODE}`,
    ),
  );
  writeBuildFile(dist);
};

if (import.meta.main) await buildApp();
