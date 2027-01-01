import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import {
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
 * scripts/lab-games/daily-lab.sh: when it starts a job on the 4090, tries again
 * or gives up. The clock, ssh, rsync and desktop-run are stubs, and `sleep`
 * only moves the clock. The stub of desktop-run runs the job's command line, so
 * the job's own look for open bot games is the real one.
 */

const script = resolve(import.meta.dir, "../scripts/lab-games/daily-lab.sh");
// A morning of waiting starts hundreds of programs, and this machine can be busy.
setDefaultTimeout(60_000);

const day = "2027-01-01";
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

interface Options {
  /** UTC, HH:MM. */
  startsAt?: string;
  /** A bot game is open on the 4090 during this many first jobs. */
  busyJobs?: number;
  /** The generator ends with this code. */
  generatorExit?: number;
  /** The first answer of desktop-run is this code, and it starts no job. */
  firstAnswer?: number;
  /** A stopped run left this job; it ends with this code. */
  leftJobExit?: number;
}

const run = ({
  startsAt = "09:00",
  busyJobs = 0,
  generatorExit = 0,
  firstAnswer = 0,
  leftJobExit,
}: Options = {}) => {
  const root = mkdtempSync(join(tmpdir(), "daily-lab-"));
  roots.push(root);
  const bin = join(root, "bin");
  const infra = join(root, "nil/infra/bin");
  mkdirSync(bin);
  mkdirSync(infra, { recursive: true });
  const stub = (path: string, lines: string) => {
    writeFileSync(path, `#!/bin/bash\n${lines}\n`, { mode: 0o755 });
  };
  writeFileSync(
    join(root, "clock"),
    String(Date.parse(`${day}T${startsAt}:00Z`) / 1000),
  );
  const pass = (seconds: string) =>
    `echo $(($(<"$HOME/clock") + ${seconds})) > "$HOME/clock"`;

  stub(
    join(bin, "date"),
    `exec ${Bun.which("date")} -u -d "@$(<"$HOME/clock")" "\${@: -1}"`,
  );
  stub(join(bin, "sleep"), pass("$1"));
  stub(
    join(bin, "ssh"),
    `case "$*" in
*/DONE) [ -e "$HOME/made" ] ;;
*list-units*) ${leftJobExit === undefined ? ":" : 'echo "job-left-lab-games.service loaded active"'} ;;
*/cmd) exit 0 ;;
*bot-open-games) echo 0 ;;
*KIT_COMMIT) echo abc ;;
*/meta) ${leftJobExit === 0 ? 'touch "$HOME/made"; ' : ""}cat "$HOME/\${@: -1}" ;;
*) echo "unexpected: $*" >&2; exit 1 ;;
esac`,
  );
  stub(join(bin, "rsync"), `echo '"games": 54' > "\${@: -1}/DONE"`);
  stub(
    join(bin, "bot-open-games"),
    `mapfile -t starts < "$HOME/starts"
((\${#starts[@]} <= ${busyJobs})) && echo 1 || echo 0`,
  );
  stub(
    join(bin, "generator"),
    `${pass("420")}
[ ${generatorExit} = 0 ] && touch "$HOME/made"
exit ${generatorExit}`,
  );
  stub(join(infra, "desktop-status"), 'echo "budget=max 12 threads"');
  stub(
    join(infra, "desktop-run"),
    `if [ ${firstAnswer} != 0 ] && [ ! -e "$HOME/answered" ]; then
  touch "$HOME/answered"; exit ${firstAnswer}
fi
date +%H:%M >> "$HOME/starts"
while [ "$1" != -- ]; do shift; done
shift
args=("\${@//\\/home\\/nilo\\/bin\\/bot-open-games/bot-open-games}")
args=("\${args[@]/#\\/home\\/nilo\\/.bun\\/bin\\/bun/generator}")
job=job$(wc -l < "$HOME/starts")
mkdir -p "$HOME/jobs/$job"
"\${args[@]}" > "$HOME/jobs/$job/log" 2>&1
printf 'started=x threads=6 mem=4G\\nexit=%s\\n' $? > "$HOME/jobs/$job/meta"
echo "started job-$job"`,
  );
  if (leftJobExit !== undefined) {
    mkdirSync(join(root, "jobs/left-lab-games"), { recursive: true });
    writeFileSync(
      join(root, "jobs/left-lab-games/meta"),
      `started=x threads=6 mem=4G\nexit=${leftJobExit}\n`,
    );
  }

  const done = spawnSync("bash", [script, "fake-host"], {
    encoding: "utf8",
    // spawnSync blocks Bun, so only this stops a script that waits forever.
    timeout: 50_000,
    env: { HOME: root, PATH: `${bin}:${process.env.PATH ?? ""}` },
  });
  const read = (path: string) =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "";
  return {
    status: done.status,
    out: done.stdout + done.stderr,
    /** When each job started, HH:MM. */
    starts: read("starts").split("\n").filter(Boolean),
    made: existsSync(join(root, `nil/wallgame-lab/${day}/DONE`)),
    failed: read(`nil/wallgame-lab/${day}.FAILED`),
  };
};

describe("daily-lab.sh", () => {
  it("looks for a slot again when a bot game stays open in the job", () => {
    const result = run({ busyJobs: 1 });
    expect(result.out).toContain("job1 did not play");
    expect(result.starts).toEqual(["09:00", "09:05"]);
    expect(result).toMatchObject({ status: 0, made: true, failed: "" });
  });

  it.each([1, 3])(
    "ends the day at once when the generator ends with %d",
    (generatorExit) => {
      const result = run({ generatorExit });
      expect(result.starts).toHaveLength(1);
      expect(result).toMatchObject({ status: 1, made: false });
      expect(result.failed).toContain(`job1 failed: exit=${generatorExit}`);
    },
  );

  it("keeps the pause and the last start when it tries again", () => {
    const { status, made, failed, starts } = run({
      startsAt: "09:55",
      busyJobs: 1000,
    });
    expect({ status, made }).toEqual({ status: 1, made: false });
    expect(failed).toContain("no slot before 11:15 UTC");
    expect(starts.slice(0, 2)).toEqual(["09:55", "10:00"]);
    expect(starts.filter((at) => at >= "10:05" && at < "10:50")).toEqual([]);
    expect(starts.filter((at) => at >= "10:50").length).toBeGreaterThan(1);
    expect(starts.filter((at) => at >= "11:15")).toEqual([]);
  });

  it("starts a job when the one a stopped run left did not play", () => {
    const result = run({ leftJobExit: 75 });
    expect(result.out).toContain("following left-lab-games");
    expect(result.starts).toHaveLength(1);
    expect(result).toMatchObject({ status: 0, made: true });
  });

  it("follows the job a stopped run left, and starts no second one", () => {
    const result = run({ leftJobExit: 0 });
    expect(result.starts).toEqual([]);
    expect(result).toMatchObject({ status: 0, made: true });
  });

  it("tries again when desktop-run has no room", () => {
    const result = run({ firstAnswer: 75 });
    expect(result).toMatchObject({ status: 0, made: true });
  });

  it("does not try again when desktop-run may have started the job", () => {
    const result = run({ firstAnswer: 255 });
    expect(result.starts).toEqual([]);
    expect(result).toMatchObject({ status: 1, made: false });
    expect(result.failed).toContain("desktop-run failed with code 255");
  });
});
