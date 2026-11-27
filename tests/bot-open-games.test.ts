/**
 * scripts/bot-open-games.sh: the games the official bot client has open, read
 * from its log. The Warden's wsl-watchdog restarts the desktop WSL only when
 * the script prints exactly "0", so a wrong 0 costs games and any failure must
 * print nothing. The log holds the bot token, so no log text may ever reach
 * the output.
 *
 * The static fixture copies the sequence of game cH9viVbp (2026-11-26): a
 * drop, a reattach, the resync's end-then-start of the same bgsId, plus an
 * eval-bar replay session, a stray end, two lines with a fake token, and a
 * DEBUG line that echoes the attach text (it must not reset the count).
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "scripts", "bot-open-games.sh");
const FIXTURE = join(
  import.meta.dir,
  "fixtures",
  "bot-client-log",
  "reattach-resync.log",
);

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "bot-open-games-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const run = (log: string, args: string[] = []) => {
  const result = Bun.spawnSync(["bash", SCRIPT, ...args], {
    env: { ...process.env, BOT_CLIENT_LOG: log },
  });
  return { out: result.stdout.toString(), code: result.exitCode };
};

/** A log line stamped `secondsAgo` before now, in the client's format. */
const line = (secondsAgo: number, text: string) =>
  `[${new Date(Date.now() - secondsAgo * 1000).toISOString()}] [INFO] ${text}\n`;

const writeLog = (name: string, content: string) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

describe("bot-open-games", () => {
  it("pairs sessions by bgsId since the last attach (fixture)", () => {
    // Open: cH9viVbp (ended, then started again by the resync), the replay
    // session and -GccaWF6. Before the attach, old_Game ended; the stray end
    // of zzzzzzzz changes nothing. The drop line is days old: no floor.
    expect(run(FIXTURE)).toEqual({ out: "3\n", code: 0 });
  });

  it("separates eval-bar replay sessions and names up to 3 ids (fixture)", () => {
    const { out, code } = run(FIXTURE, ["--detail"]);
    expect(code).toBe(0);
    expect(out.trim().split(" ").slice(0, 3)).toEqual([
      "open=3",
      "games=2",
      "eval=1",
    ]);
    const ids = out.trim().split(" ")[3];
    expect(ids.startsWith("ids=")).toBe(true);
    expect(ids.slice(4).split(",").sort()).toEqual(
      ["-GccaWF6", "KqbeyXIF_V1StGXR8_Z5jdHi6B-myT", "cH9viVbp"].sort(),
    );
    expect(out.length).toBeLessThan(1024);
  });

  it("never prints log text, in either mode", () => {
    for (const args of [[], ["--detail"]]) {
      const { out } = run(FIXTURE, args);
      expect(out).not.toContain("TOKEN");
      expect(out).not.toContain("official");
    }
  });

  it("leaves out the ids when more than 3 sessions are open", () => {
    let content = line(600, "Successfully attached with 5 bot(s)");
    for (const id of ["aaaaaaaa", "bbbbbbbb", "cccccccc", "dddddddd"]) {
      content += line(500, `Starting game session ${id} for bot dw-easy`);
    }
    expect(run(writeLog("four.log", content), ["--detail"]).out).toBe(
      "open=4 games=4 eval=0\n",
    );
  });

  it("keeps the dropped games as a floor for 120 s after a drop", () => {
    const recent =
      line(900, "Successfully attached with 5 bot(s)") +
      line(
        30,
        "Disconnected: dropping 2 session(s) here and in their engines",
      ) +
      line(25, "Successfully attached with 5 bot(s)");
    const path = writeLog("recent-drop.log", recent);
    expect(run(path)).toEqual({ out: "2\n", code: 0 });
    expect(run(path, ["--detail"]).out).toBe("open=2 games=0 eval=0 floor=2\n");

    const old =
      line(
        600,
        "Disconnected: dropping 3 session(s) here and in their engines",
      ) + line(590, "Successfully attached with 5 bot(s)");
    expect(run(writeLog("old-drop.log", old))).toEqual({ out: "0\n", code: 0 });
  });

  it("reads log lines the bot client still writes", () => {
    // A reworded line would make the script match nothing and print 0 for
    // ever, which tells the watchdog that a restart is safe.
    const source = readFileSync(
      join(
        import.meta.dir,
        "..",
        "official-custom-bot-client",
        "src",
        "ws-client.ts",
      ),
      "utf8",
    );
    for (const template of [
      "logger.info(`Successfully attached with ${",
      "`Starting game session ${message.bgsId} for bot ${",
      "logger.info(`Ending game session ${message.bgsId}`)",
      "`Disconnected: dropping ${bgsIds.size} session(s)",
    ]) {
      expect(
        source.includes(template),
        `ws-client.ts no longer logs "${template}"; update scripts/bot-open-games.sh and this test together`,
      ).toBe(true);
    }
  });

  it("prints nothing and fails when it cannot count", () => {
    const failures = [
      run(join(dir, "missing.log")),
      run(
        writeLog(
          "no-attach.log",
          line(60, "Starting game session aaaaaaaa for bot dw-easy"),
        ),
      ),
      run(FIXTURE, ["--bogus"]),
    ];
    for (const result of failures) {
      expect(result).toEqual({ out: "", code: 1 });
    }
  });
});
