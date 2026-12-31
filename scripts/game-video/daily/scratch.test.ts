import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { testTmp } from "../test-tmp";
import { KEEP_DAYS, dropVetScratch, scratchDir } from "./scratch.mjs";

const tmp = testTmp();

const ID = "v-2026-12-24-1";
const DAY = 24 * 3_600_000;

describe("the scratch folders of crew.mjs (scratch.mjs)", () => {
  test("a new folder clears the old ones, and nothing else", () => {
    const root = tmp.dir("root-");
    const now = Date.now();
    const make = (name: string, days: number) => {
      const path = join(root, name);
      mkdirSync(path);
      writeFileSync(join(path, "a.png"), "x");
      const at = new Date(now - days * DAY);
      utimesSync(path, at, at);
      return path;
    };
    const old = KEEP_DAYS + 1;
    const gone = [
      make(`daily-vet-${ID}-OaOAif`, old),
      make(`daily-script-review-${ID}-OaOAif`, old),
      make(`wallgame-storyboard-${ID}-OaOAif`, old),
    ];
    const stay = [
      make(`daily-vet-${ID}-aaaaaa`, KEEP_DAYS - 1),
      // Not a name that scratchDir gives.
      make("daily-vet-mine", old),
      make(`daily-vet-${ID}-OaOAif-kept`, old),
      make("growth-media", old),
    ];
    // A link with such a name, to a folder that must stay.
    const linked = make("linked", old);
    symlinkSync(linked, join(root, `daily-vet-${ID}-link00`));

    const made = scratchDir("daily-vet", ID, { root, now });
    expect(basename(made)).toMatch(/^daily-vet-v-2026-12-24-1-[\w]{6}$/);
    expect(gone.filter(existsSync)).toEqual([]);
    expect([...stay, linked, join(linked, "a.png")].every(existsSync)).toBe(
      true,
    );
  });

  test("a vet's folder goes by its notes file, only for its own item and only from the temp folder", () => {
    const root = tmp.dir("root-");
    const dir = scratchDir("daily-vet", ID, { root });
    const notes = join(dir, "notes.txt");
    writeFileSync(notes, "VERDICT: pass");
    expect(dropVetScratch("v-2026-12-24-2", notes, root)).toBeNull();
    expect(dropVetScratch(ID, notes, join(root, "other"))).toBeNull();
    const script = scratchDir("daily-script-review", ID, { root });
    expect(dropVetScratch(ID, join(script, "notes.txt"), root)).toBeNull();
    const own = tmp.dir("own-");
    expect(dropVetScratch(ID, join(own, "notes.txt"), root)).toBeNull();
    expect([dir, script, own].every(existsSync)).toBe(true);
    expect(dropVetScratch(ID, notes, root)).toBe(dir);
    expect(existsSync(dir)).toBe(false);
  });
});
