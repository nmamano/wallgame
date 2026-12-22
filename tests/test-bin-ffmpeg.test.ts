import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { kitFiles } from "../scripts/game-video/daily/ship.mjs";

/** scripts/test-bin/ffmpeg: the ffmpeg of test runs, and of nothing else. */

const repoRoot = resolve(import.meta.dir, "..");
const testBin = join(repoRoot, "scripts/test-bin");
const root = mkdtempSync(join(tmpdir(), "test-bin-ffmpeg-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A folder with a stub ffmpeg that prints each argument and exits with 7. */
const real = join(root, "real bin");
mkdirSync(real);
writeFileSync(
  join(real, "ffmpeg"),
  `#!/bin/sh\nfor a in "$@"; do printf '[%s]' "$a"; done\nexit 7\n`,
  { mode: 0o755 },
);

const run = (path: string[], args: string[]) =>
  spawnSync("ffmpeg", args, {
    encoding: "utf8",
    env: { PATH: path.join(":") },
  });

describe("scripts/test-bin/ffmpeg", () => {
  it("passes every argument and the exit code through, with one CPU", () => {
    const result = run(
      [testBin, real, "/usr/bin", "/bin"],
      ["-vf", "select='eq(n,1)',scale=2:-2", "", "a b*.mp4", "$HOME"],
    );
    expect(result.stdout).toBe(
      "[-cpucount][1][-vf][select='eq(n,1)',scale=2:-2][][a b*.mp4][$HOME]",
    );
    expect(result.status).toBe(7);
  });

  it("skips the wrapper of another checkout, so two never call each other", () => {
    const other = join(root, "other/scripts/test-bin");
    mkdirSync(other, { recursive: true });
    copyFileSync(join(testBin, "ffmpeg"), join(other, "ffmpeg"));
    expect(run([testBin, other, real], ["-version"]).stdout).toBe(
      "[-cpucount][1][-version]",
    );
  });

  it("does not call itself through a relative PATH entry", () => {
    const result = spawnSync("ffmpeg", ["-version"], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 4000,
      env: { PATH: `${testBin}:scripts/test-bin:${real}` },
    });
    expect(result.stdout).toBe("[-cpucount][1][-version]");
  });

  it("says what is wrong when there is no real ffmpeg", () => {
    const result = run([testBin, join(root, "none")], ["-version"]);
    expect(result.status).toBe(127);
    expect(result.stderr).toContain("no real ffmpeg on PATH");
  });

  it("is not in the 4090 kit", () => {
    // The kit is the renderer's imports and these data paths; the big data
    // folders are not in git, so the list here is the code alone.
    const files = kitFiles(repoRoot, ["scripts/game-video/stage.html"]);
    expect(files).toContain("scripts/game-video/render-game-video.mjs");
    expect(files.filter((f) => f.includes("test-bin"))).toEqual([]);
  });

  it("is named only by the two test runners", () => {
    const found = spawnSync(
      "git",
      ["grep", "-lF", "test-bin", "--", ".", ":!*.md", ":!tests/"],
      { cwd: repoRoot, encoding: "utf8" },
    );
    expect(found.stdout.trim().split("\n").sort()).toEqual([
      ".husky/pre-push",
      "scripts/run-tests.ts",
      "scripts/test-bin/ffmpeg",
    ]);
  });
});
