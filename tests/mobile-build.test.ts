/**
 * The phone app's files (mobile/build-app.ts): which ones go in, and one id in
 * the page, in build.json and in the file list.
 */
import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sealBuild } from "../mobile/build-app";
import { goesIntoApp, IN_APP, NOT_IN_APP } from "../mobile/public-files";
import type { AppBuild } from "../shared/contracts/app-build";

test("somebody has decided about each public file of the site", () => {
  const folder = join(import.meta.dir, "../frontend/public");
  const names = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    // Not in git: made by the game video tools.
    .filter((name) => !name.startsWith("replays/"));
  expect(names.length).toBeGreaterThan(100);
  const undecided = names.filter(
    (name) =>
      [...IN_APP, ...NOT_IN_APP].filter((form) => form.test(name)).length !== 1,
  );
  expect(undecided).toEqual([]);
});

// The license of the others is for the website only (task 75be80ed).
test("of the songs, only the one by YannZ goes into the app", () => {
  const songs = readdirSync(
    join(import.meta.dir, "../frontend/public/audio/songs"),
  );
  expect(songs.length).toBeGreaterThan(1);
  expect(songs.filter((name) => goesIntoApp(`audio/songs/${name}`))).toEqual([
    "song1.mp3",
  ]);
});

const folder = mkdtempSync(join(tmpdir(), "app-build-"));
afterAll(() => {
  rmSync(folder, { recursive: true });
});
const write = (name: string, text: string) =>
  writeFileSync(join(folder, name), text);
const read = (name: string) => readFileSync(join(folder, name), "utf8");

test("the page, build.json and the hashes agree on the id", () => {
  write("index.html", '<meta name="wall-game-build" content="">');
  write("a.js", "1");
  const id = sealBuild(folder);
  expect(id).toMatch(/^[0-9a-f]{16}$/);
  expect(read("index.html")).toBe(
    `<meta name="wall-game-build" content="${id}">`,
  );
  const build = JSON.parse(read("build.json")) as AppBuild;
  expect(build.id).toBe(id);
  expect(build.files.map(({ name }) => name)).toEqual(["a.js", "index.html"]);
  for (const { name, hash } of build.files)
    expect(hash).toBe(createHash("sha256").update(read(name)).digest("hex"));

  expect(sealBuild(folder)).toBe(id);
  write("a.js", "2");
  expect(sealBuild(folder)).not.toBe(id);
});

test("no id without its one place in the page", () => {
  write("index.html", "<html></html>");
  expect(() => sealBuild(folder)).toThrow("exactly one tag");
});

// A renamed file would leave the list without a word, and then a deploy goes out
// without the test on the phones.
test("each path that the app's start depends on is there", () => {
  const root = join(import.meta.dir, "..");
  const paths = readFileSync(join(root, "mobile/start-depends-on.txt"), "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  expect(paths.length).toBeGreaterThan(10);
  expect(paths.filter((path) => !existsSync(join(root, path)))).toEqual([]);
});
