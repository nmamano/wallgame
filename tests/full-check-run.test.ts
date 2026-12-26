import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * scripts/full-check-run.sh: one run in a clean copy. The commit is a small one
 * of its own, and the tools it starts (bun, docker, ...) are stubs.
 */

// Each run starts dozens of programs, and this machine can be busy.
setDefaultTimeout(20_000);

const scripts = resolve(import.meta.dir, "../scripts");
const roots: string[] = [];
const leftGroups: number[] = [];
afterAll(() => {
  for (const group of leftGroups) {
    try {
      process.kill(-group, "SIGKILL");
    } catch {
      // It has ended.
    }
  }
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

interface Options {
  /** What `bun run test` prints as its last summary line. */
  results?: string;
  /** `bun run test` ends with this code. */
  testExit?: number;
  /** ESLint hangs until it is stopped. */
  hang?: boolean;
  withPinnedBun?: boolean;
}

const setUp = ({
  results = "Results: 2 passed, 0 failed",
  testExit = 0,
  hang = false,
  withPinnedBun = true,
}: Options = {}) => {
  const root = mkdtempSync(join(tmpdir(), "full-check-run-"));
  roots.push(root);
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  const cache = join(root, "cache/wallgame-full-check");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  mkdirSync(bin);
  const stub = (name: string, lines: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${lines}\n`, { mode: 0o755 });
  };
  const seen = join(root, "seen.txt");
  const hanging = join(root, "hanging.txt");
  stub(
    "bun",
    `case "$*" in
--version) echo 9.9.9 ;;
"run lint:check") env | grep '^GIT_' >> '${seen}'; echo "$PWD" >> '${seen}'
  ${hang ? `ps -o pgid= -p $$ > '${hanging}'; sleep 60` : ":"} ;;
"run test") echo "Found 2 test files, running 4 at a time"; echo "${results}"
  exit ${testExit} ;;
esac`,
  );
  for (const name of ["ffmpeg", "cmake", "g++", "node", "docker"]) {
    stub(name, "exit 0");
  }
  writeFileSync(join(repo, "Dockerfile"), "ARG BUN_VERSION=9.9.9\n");
  copyFileSync(
    join(scripts, "run-parallel.sh"),
    join(repo, "scripts/run-parallel.sh"),
  );
  if (withPinnedBun) {
    writeFileSync(join(repo, "scripts/pinned-bun.sh"), 'exec "$@"\n');
  }
  const env = {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    HOME: root,
    XDG_CACHE_HOME: join(root, "cache"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (...args: string[]) => {
    const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", env });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "one");
  const sha = git("rev-parse", "HEAD");
  // A later commit, so a checkout of `sha` in this repository would show.
  writeFileSync(join(repo, "later.txt"), "later\n");
  git("add", ".");
  git("commit", "-q", "-m", "two");

  const result = join(root, "result");
  const args = [
    join(scripts, "full-check-run.sh"),
    sha,
    join(repo, ".git"),
    result,
  ];
  const run = (extra: Record<string, string> = {}) => {
    const done = spawnSync("bash", args, {
      cwd: repo,
      encoding: "utf8",
      env: { ...env, ...extra },
    });
    return {
      status: done.status,
      out: done.stdout + done.stderr,
      facts: readFileSync(result, "utf8").trim().split("\n"),
    };
  };
  /** Starts a run that hangs in ESLint, and gives its process and group. */
  const runUntilItHangs = async () => {
    const child = spawn("bash", args, { cwd: repo, env, stdio: "ignore" });
    const ended = new Promise<number | null>((done) => {
      child.on("exit", (code) => done(code));
    });
    while (!existsSync(hanging) || readFileSync(hanging, "utf8") === "") {
      await Bun.sleep(20);
    }
    const group = Number(readFileSync(hanging, "utf8"));
    leftGroups.push(group);
    return { child, ended, group };
  };
  const tmpFolder = () => readFileSync(join(cache, "tmpdir"), "utf8").trim();
  /** The folders of a run that are still there. */
  const left = () =>
    [join(cache, "run"), tmpFolder()].filter((dir) => existsSync(dir));
  const checked = () =>
    readFileSync(seen, "utf8").trim().split("\n").filter(Boolean);
  return { run, runUntilItHangs, git, left, tmpFolder, checked, repo, cache };
};

const alive = (group: number) =>
  spawnSync("kill", ["-0", "--", `-${String(group)}`]).status === 0;

describe("one run of the full check", () => {
  it("is green when every check and every test file passed, and leaves nothing", () => {
    const box = setUp();
    const { status, facts, out } = box.run();
    expect(out).toContain("✅ ESLint");
    expect(status).toBe(0);
    expect(facts).toContain("test_files=2");
    expect(facts.at(-1)).toBe("verdict=green");
    expect(box.left()).toEqual([]);
    // Chrome's longest socket path in our tests must have 107 characters at most.
    const socket =
      "/wallgame-test-XXXXXX/game-video-test-XXXXXX/org.chromium.Chromium.XXXXXX/SingletonSocket";
    expect((box.tmpFolder() + socket).length).toBeLessThanOrEqual(107);
  });

  it("is red when a test file failed or did not run", () => {
    for (const results of [
      "Results: 1 passed, 1 failed",
      "Results: 1 passed, 0 failed",
      "no summary",
    ]) {
      const { status, facts } = setUp({ results }).run();
      expect(status).toBe(1);
      expect(facts.at(-1)).toBe("verdict=red");
    }
  });

  it("has no verdict when the test database did not start", () => {
    // The line as scripts/run-tests.ts has it: the two must stay the same.
    const line = /const NO_DATABASE = "(.+)";/.exec(
      readFileSync(join(scripts, "run-tests.ts"), "utf8"),
    )?.[1];
    if (!line) throw new Error("run-tests.ts has no NO_DATABASE line");
    const box = setUp({ results: line, testExit: 1 });
    const { status, out, facts } = box.run();
    expect(status).toBe(3);
    expect(out).toContain("✗ No verdict: no test file ran");
    expect(facts.join()).not.toContain("verdict=");
    expect(box.left()).toEqual([]);

    // A migration that fails also runs no file, and is the commit's fault.
    const migration = setUp({ results: "error: bad column", testExit: 1 });
    expect(migration.run().facts.at(-1)).toBe("verdict=red");
  });

  it("does not touch the repository that GIT_DIR names", () => {
    const box = setUp();
    const { status } = box.run({
      GIT_DIR: join(box.repo, ".git"),
      GIT_WORK_TREE: box.repo,
    });
    expect(status).toBe(0);
    expect(box.git("symbolic-ref", "HEAD")).toBe("refs/heads/main");
    expect(box.git("status", "--porcelain")).toBe("");
    // The checks ran in the copy, with none of git's repository variables.
    expect(box.checked().at(-1)).toBe(join(box.cache, "run/src"));
    expect(box.checked().join("\n")).not.toMatch(/GIT_(DIR|WORK_TREE)/);
  });

  it("has no verdict for a commit that cannot name its Bun, and cleans up", () => {
    const box = setUp({ withPinnedBun: false });
    const { status, out } = box.run();
    expect(status).toBe(3);
    expect(out).toContain("✗ No verdict: this commit cannot name its Bun");
    expect(box.left()).toEqual([]);
  });

  it("stops its checks when it is stopped", async () => {
    const box = setUp({ hang: true });
    const { child, ended, group } = await box.runUntilItHangs();
    const start = performance.now();
    child.kill("SIGTERM");
    expect(await ended).toBe(3);
    expect(performance.now() - start).toBeLessThan(4000);
    expect(alive(group)).toBe(false);
    expect(box.left()).toEqual([]);
  });

  it("keeps the next run away while the checks of a killed one go on", async () => {
    const box = setUp({ hang: true });
    const { child, ended, group } = await box.runUntilItHangs();
    child.kill("SIGKILL");
    await ended;
    expect(alive(group)).toBe(true);
    roots.push(box.tmpFolder());
    const { status, out } = box.run();
    expect(status).toBe(3);
    expect(out).toContain("another full check runs on this machine");
    expect(existsSync(join(box.cache, "run/src/Dockerfile"))).toBe(true);
  });
});
