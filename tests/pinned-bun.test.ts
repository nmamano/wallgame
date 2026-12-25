import { afterAll, describe, expect, it } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** scripts/pinned-bun.sh: the local checks run production's Bun version. */

const repoRoot = resolve(import.meta.dir, "..");
const root = mkdtempSync(join(tmpdir(), "pinned-bun-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const script = (path: string, lines: string) =>
  writeFileSync(path, `#!/bin/sh\n${lines}\n`, { mode: 0o755 });

/**
 * A machine with Bun 0.0.1, a checkout whose Dockerfile pins `pinned`, and a
 * stub docker: its `cp` puts a Bun that says `inImage` in place, slowly, or
 * fails when that is null.
 */
let machines = 0;
const machine = (pinned: string, inImage: string | null) => {
  const dir = join(root, String(machines++));
  const bin = join(dir, "bin");
  const cache = join(dir, "cache/wallgame-bun", pinned);
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(bin);
  copyFileSync(
    join(repoRoot, "scripts/pinned-bun.sh"),
    join(dir, "scripts/pinned-bun.sh"),
  );
  writeFileSync(join(dir, "Dockerfile"), `ARG BUN_VERSION=${pinned}\n`);
  script(join(bin, "bun"), "echo 0.0.1");
  const calls = join(dir, "docker.txt");
  script(
    join(bin, "docker"),
    inImage === null
      ? "exit 1"
      : `echo "$*" >> '${calls}'
case $1 in
create) echo box ;;
cp) printf '#!/bin/sh\\n' > "$3"; chmod +x "$3"; sleep 0.3; echo 'echo ${inImage}' >> "$3" ;;
esac`,
  );
  const run = async (...command: string[]) => {
    const child = Bun.spawn(["sh", "scripts/pinned-bun.sh", ...command], {
      cwd: dir,
      env: {
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: dir,
        XDG_CACHE_HOME: join(dir, "cache"),
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, status] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout: stdout.trim(), stderr, status };
  };
  const dockerCalls = () =>
    existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [];
  return { cache, run, dockerCalls };
};

describe("scripts/pinned-bun.sh", () => {
  it("gives the pinned Bun to the command and to each Bun that it starts", async () => {
    const { cache, run } = machine(Bun.version, null);
    mkdirSync(cache, { recursive: true });
    symlinkSync(process.execPath, join(cache, "bun"));
    const nested = `
      const version = (bun) => Bun.spawnSync([bun, "--version"]).stdout.toString().trim();
      console.log([Bun.version, version(process.execPath), version("bun")].join(" "));`;
    const { stdout, stderr, status } = await run("bun", "-e", nested);
    expect(stdout).toBe(`${Bun.version} ${Bun.version} ${Bun.version}`);
    expect(stderr).toBe(
      `Bun ${Bun.version}, as in the Dockerfile (this machine has 0.0.1).\n`,
    );
    expect(status).toBe(0);
  });

  it("takes a missing Bun from the image once, also for runs at the same time", async () => {
    const { cache, run, dockerCalls } = machine("9.9.9", "9.9.9");
    const runs = await Promise.all([1, 2, 3].map(() => run("bun")));
    expect(runs.map((r) => r.stdout)).toEqual(["9.9.9", "9.9.9", "9.9.9"]);
    // No half-made copy and no container is left.
    expect(readdirSync(cache)).toEqual(["bun"]);
    const count = (call: string) =>
      dockerCalls().filter((c) => c.startsWith(call)).length;
    expect(count("rm box")).toBe(count("create oven/bun:9.9.9-slim"));

    const before = dockerCalls().length;
    expect((await run("bun")).stdout).toBe("9.9.9");
    expect(dockerCalls()).toHaveLength(before);
  });

  for (const [why, inImage] of [
    ["Docker does not work", null],
    ["the copy is another version", "9.9.8"],
  ] as const) {
    it(`warns and uses the machine's Bun when ${why}`, async () => {
      const { cache, run } = machine("9.9.9", inImage);
      const { stdout, stderr, status } = await run("bun");
      expect(stdout).toBe("0.0.1");
      expect(stderr).toContain("Bun 0.0.1, NOT the 9.9.9 of the Dockerfile");
      expect(status).toBe(0);
      expect(readdirSync(cache)).toEqual([]);
    });
  }

  it("keeps the command's arguments and its exit code", async () => {
    const { run } = machine("0.0.1", null);
    const { stdout, stderr, status } = await run(
      "sh",
      "-c",
      'printf "[%s]" "$@"; exit 7',
      "sh",
      "a b",
      "",
    );
    expect(stdout).toBe("[a b][]");
    expect(stderr).toBe("Bun 0.0.1, as in the Dockerfile.\n");
    expect(status).toBe(7);
  });
});

describe("the pinned Bun version", () => {
  const read = (file: string) => readFileSync(join(repoRoot, file), "utf8");

  it("is the same in GitHub CI and in the Dockerfile", () => {
    const pinned =
      /^ARG BUN_VERSION=(\S+)$/m.exec(read("Dockerfile"))?.[1] ?? "none";
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
    const inCi = [
      ...read(".github/workflows/ci.yml").matchAll(/bun-version: (\S+)/g),
    ].map((match) => match[1]);
    expect(inCi).toEqual([pinned]);
  });

  it("runs the test and ci scripts", () => {
    const { scripts } = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };
    expect(scripts.test).toStartWith("sh scripts/pinned-bun.sh ");
    expect(scripts.ci).toStartWith("sh scripts/pinned-bun.sh ");
  });
});
