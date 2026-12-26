import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * scripts/full-check.sh: when a run on the other machine counts, and what the
 * pre-push hook may accept. The other machine is a folder: stubs of ssh and
 * scp run their command there, and a stub runner makes the job folders that
 * the test asks for. The checks themselves are stubs too.
 */

// Each run starts dozens of programs, and this machine can be busy.
setDefaultTimeout(20_000);

const script = resolve(import.meta.dir, "../scripts/full-check.sh");
const zero = "0".repeat(40);
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** One job on the other machine: the files it leaves in its folder. */
interface Job {
  exit?: number;
  verdict?: "green" | "red";
  log?: string;
  frozen?: boolean;
}
const GREEN: Job = { exit: 0, verdict: "green", log: "all good" };
const RED: Job = { exit: 1, verdict: "red", log: "❌ Tests failed" };

/** `jobs` in the order they start; `here` is the verdict of a run here. */
const setUp = (
  jobs: Job[],
  here: "green" | "red" | "none" = "green",
  jobsGoOn = false,
) => {
  const root = mkdtempSync(join(tmpdir(), "full-check-"));
  roots.push(root);
  const repo = join(root, "repo");
  const there = join(root, "there");
  const bin = join(root, "bin");
  const tmp = join(root, "tmp");
  for (const dir of [repo, there, bin, tmp, join(repo, "scripts")]) {
    mkdirSync(dir, { recursive: true });
  }
  const stub = (name: string, lines: string) => {
    writeFileSync(join(bin, name), `#!/bin/bash\n${lines}\n`, { mode: 0o755 });
  };
  // Both skip their options; ssh's last arguments are one command line.
  const skipOptions = `while [[ $1 == -* ]]; do [[ $1 == -q ]] && shift || shift 2; done`;
  stub(
    "ssh",
    `${skipOptions}\nshift\ncd '${there}' && HOME='${there}' exec bash -c "$*"`,
  );
  stub("scp", `${skipOptions}\ncp '${there}'/$(echo "$1" | cut -d: -f2) "$2"`);
  const asked = join(root, "asked.txt");
  const stops = join(root, "stops.txt");
  stub(
    "systemctl",
    `case "$*" in
*" stop "*) echo "$*" >> '${stops}' ;;
*) echo "$*" >> '${asked}'; exit ${jobsGoOn ? "0" : "1"} ;;
esac`,
  );
  jobs.forEach((job, i) => {
    const dir = join(there, `jobs/${String(i + 1)}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "meta"),
      `started=now\n${job.exit === undefined ? "" : `exit=${String(job.exit)}\n`}`,
    );
    if (job.log) writeFileSync(join(dir, "log"), `${job.log}\n`);
    if (job.verdict) {
      writeFileSync(
        join(dir, "result"),
        `test_files=3\nverdict=${job.verdict}\n`,
      );
    }
    if (job.frozen) writeFileSync(join(dir, "freezes"), "froze=a\nthawed=b\n");
  });
  const started = join(root, "started.txt");
  writeFileSync(started, "");
  stub(
    "runner",
    `echo "$*" >> '${started}'
n=$(wc -l < '${started}')
[ -d '${there}'/jobs/$n ] || { echo "no room" >&2; exit 75; }
echo "started job-$n"
echo "folder: ~/jobs/$n (log, cmd, meta)"`,
  );

  copyFileSync(script, join(repo, "scripts/full-check.sh"));
  const ranHere = join(root, "here.txt");
  writeFileSync(
    join(repo, "scripts/full-check-run.sh"),
    `echo "$1" >> '${ranHere}'\necho verdict=${here} > "$3"\nexit ${{ green: "0", red: "1", none: "3" }[here]}\n`,
  );
  const env = {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    HOME: root,
    TMPDIR: tmp,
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
  const commit = (message: string) => {
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  git("config", "wallgame.fullCheckHost", "someone@there");
  git("config", "wallgame.fullCheckRunner", join(bin, "runner"));
  const sha = commit("one");

  const lines = (path: string) =>
    existsSync(path)
      ? readFileSync(path, "utf8").split("\n").filter(Boolean)
      : [];
  const run = (...args: string[]) => {
    const result = spawnSync("bash", ["scripts/full-check.sh", ...args], {
      cwd: repo,
      encoding: "utf8",
      env,
    });
    return {
      status: result.status,
      out: result.stdout + result.stderr,
      jobs: lines(started),
      here: lines(ranHere),
      left: readdirSync(tmp),
    };
  };
  const recorded = (...tips: string[]) =>
    spawnSync("bash", ["scripts/full-check.sh", "--recorded"], {
      cwd: repo,
      encoding: "utf8",
      env,
      input: tips
        .map((tip) => `refs/heads/x ${tip} refs/heads/x ${zero}\n`)
        .join(""),
    }).status === 0;
  const start = () =>
    spawn("bash", ["scripts/full-check.sh"], {
      cwd: repo,
      env,
      stdio: "ignore",
    });
  return {
    run,
    start,
    recorded,
    commit,
    git,
    sha,
    there,
    asked: () => lines(asked),
    stopped: () => lines(stops),
    history: () => lines(join(repo, ".git/full-check/history.log")),
  };
};

describe("full check: when a run counts", () => {
  it("records a green run, and does not run that commit again", () => {
    const box = setUp([GREEN]);
    expect(box.recorded(box.sha)).toBe(false);
    const first = box.run();
    expect(first.status).toBe(0);
    expect(first.out).toContain("all good");
    expect(first.jobs).toHaveLength(1);
    expect(first.jobs[0]).toStartWith(
      `--wait 60 wg-gate-${box.sha.slice(0, 8)} 6 4G -- `,
    );
    expect(first.here).toEqual([]);
    expect(first.left).toEqual([]);
    expect(box.recorded(box.sha)).toBe(true);

    const second = box.run();
    expect(second.status).toBe(0);
    expect(second.jobs).toHaveLength(1);
  });

  it("a red run is final: no second try, no run here, no record", () => {
    const box = setUp([RED, GREEN]);
    const { status, out, jobs, here } = box.run();
    expect(status).toBe(1);
    expect(out).toContain("❌ Tests failed");
    expect(jobs).toHaveLength(1);
    expect(here).toEqual([]);
    expect(box.recorded(box.sha)).toBe(false);
  });

  it("a paused run has no verdict, green or red, and runs again", () => {
    const box = setUp([
      { ...RED, frozen: true },
      { ...GREEN, frozen: true },
      GREEN,
    ]);
    const { status, out, jobs, here } = box.run();
    expect(status).toBe(0);
    expect(jobs).toHaveLength(3);
    expect(here).toEqual([]);
    // The red one is not hidden.
    expect(out).toContain("❌ Tests failed");
    expect(out).toContain("paused the job, and checks failed in that run");
  });

  it("a real red after a paused run stays red", () => {
    const box = setUp([{ ...GREEN, frozen: true }, RED]);
    expect(box.run().status).toBe(1);
    expect(box.recorded(box.sha)).toBe(false);
  });

  it("no slot or a stopped job runs again, and an exit code alone is no verdict", () => {
    const box = setUp([{ exit: 75 }, {}, { exit: 0, verdict: "red" }]);
    const { status, out, jobs, here } = box.run();
    expect(out).toContain("no free slot in time");
    expect(out).toContain("ended without an exit code");
    expect(out).toContain("exit 0 and the result 'verdict=red'");
    expect(jobs).toHaveLength(3);
    // After the third try the same checks run here, and their verdict counts.
    expect(here).toEqual([box.sha]);
    expect(status).toBe(0);
    expect(box.recorded(box.sha)).toBe(true);
    // Every try is in the history, and the job with no exit code was stopped.
    expect(box.history()).toHaveLength(4);
    expect(box.stopped()).toEqual(["--user stop job-2"]);

    const crash = setUp([{ exit: 1 }, GREEN]);
    const second = crash.run();
    expect(second.out).toContain("exit 1 and the result ''");
    expect(second.jobs).toHaveLength(2);
    expect(second.status).toBe(0);
  });

  it("stops the job on the other machine when it is stopped itself", async () => {
    const box = setUp([{}], "green", true);
    const child = box.start();
    const ended = new Promise((done) => child.on("exit", done));
    while (box.asked().length === 0) await Bun.sleep(20);
    child.kill("SIGTERM");
    expect(await ended).toBe(130);
    expect(box.stopped()).toEqual(["--user stop job-1"]);
    expect(box.recorded(box.sha)).toBe(false);
  });

  it("runs here when the other machine cannot, and a red here is red", () => {
    const refused = setUp([], "red");
    const { status, out, here } = refused.run();
    expect(status).toBe(1);
    expect(out).toContain("it did not start the job (exit 75)");
    expect(here).toEqual([refused.sha]);
    expect(refused.recorded(refused.sha)).toBe(false);

    const noTool = setUp([{ exit: 3, log: "✗ No verdict: no ffmpeg here" }]);
    const second = noTool.run();
    expect(second.status).toBe(0);
    expect(second.out).toContain("gives no verdict: no ffmpeg here");
    expect(second.jobs).toHaveLength(1);

    // No verdict on both machines: it stops, and the push hook gets no record.
    const nowhere = setUp([{ exit: 3, log: "✗ No verdict: no room" }], "none");
    const third = nowhere.run();
    expect(third.status).toBe(3);
    expect(third.out).toContain("has no verdict");
    expect(third.jobs).toHaveLength(1);
    expect(third.here).toEqual([nowhere.sha]);
    expect(nowhere.recorded(nowhere.sha)).toBe(false);

    const noConfig = setUp([GREEN]);
    noConfig.git("config", "--unset", "wallgame.fullCheckHost");
    expect(noConfig.run().here).toEqual([noConfig.sha]);
  });
});

describe("full check: what a push may use", () => {
  it("accepts the record of the exact commit only, for every pushed tip", () => {
    const box = setUp([GREEN]);
    expect(box.run().status).toBe(0);
    const other = box.commit("two");
    expect(box.recorded(box.sha)).toBe(true);
    expect(box.recorded(other)).toBe(false);
    expect(box.recorded(box.sha, other)).toBe(false);
    expect(box.recorded(other, box.sha)).toBe(false);
    // A branch deletion pushes no commit, so it proves nothing by itself.
    expect(box.recorded(box.sha, zero)).toBe(true);
    expect(box.recorded(zero)).toBe(false);
    expect(box.recorded()).toBe(false);
  });

  it("checks the named commit and sends exactly that one", () => {
    const box = setUp([GREEN]);
    const other = box.commit("two");
    expect(box.run(box.sha.slice(0, 10)).status).toBe(0);
    expect(box.recorded(box.sha)).toBe(true);
    expect(box.recorded(other)).toBe(false);
    const sent = spawnSync("git", ["for-each-ref", "--format=%(objectname)"], {
      cwd: join(box.there, ".cache/wallgame-full-check/repo.git"),
      encoding: "utf8",
    });
    expect(sent.stdout.trim()).toBe(box.sha);
  });
});
