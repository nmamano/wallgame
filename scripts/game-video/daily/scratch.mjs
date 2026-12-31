/**
 * The scratch folders that crew.mjs makes in the system's temp folder for a
 * reviewer or a storyboard, and their end: nobody deleted them, and 51 vet
 * folders held 2.1 GB (Wall Game PM, 2026-12-31).
 *
 * A vet's folder goes when its PASS is stored with its notes. Every other
 * one (a fail, a job that broke, a script review, a storyboard) stays for
 * KEEP_DAYS, so that its frames can be read, and the next new folder clears
 * it. Only real folders of this user with a name that scratchDir gives are
 * ever deleted.
 */
import { lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

/** How long a folder stays after its last new file. */
export const KEEP_DAYS = 7;

/** @typedef {"daily-vet" | "daily-script-review" | "wallgame-storyboard"} Family */

/** A folder's name: its family, the item's id and mkdtemp's 6 characters. */
const NAME =
  /^(daily-vet|daily-script-review|wallgame-storyboard)-(v-\d{4}-\d{2}-\d{2}-\d+)-[A-Za-z0-9]{6}$/;

/** The folder's stat when it is a real folder of this user, or null. */
const ownFolder = (path) => {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  return stat?.isDirectory() && stat.uid === process.getuid?.() ? stat : null;
};

/**
 * A new folder for one run on item `id`. The old ones go first.
 * @param {Family} family
 * @param {string} id
 * @param {{ root?: string, now?: number }} [where] for a test
 */
export const scratchDir = (
  family,
  id,
  { root = tmpdir(), now = Date.now() } = {},
) => {
  const oldest = now - KEEP_DAYS * 24 * 3_600_000;
  for (const name of readdirSync(root).filter((n) => NAME.test(n))) {
    const path = join(root, name);
    const stat = ownFolder(path);
    if (stat && stat.mtimeMs < oldest) {
      rmSync(path, { recursive: true, force: true });
    }
  }
  return mkdtempSync(join(root, `${family}-${id}-`));
};

/**
 * Delete the vet folder of item `id` that holds `notesFile`. Nothing is
 * deleted when the file is not in one.
 * @param {string} id
 * @param {string} notesFile
 * @param {string} [root] for a test
 * @returns {string | null} the folder that went
 */
export const dropVetScratch = (id, notesFile, root = tmpdir()) => {
  const dir = dirname(resolve(notesFile));
  const [, family, item] = NAME.exec(basename(dir)) ?? [];
  if (
    dirname(dir) !== resolve(root) ||
    family !== "daily-vet" ||
    item !== id ||
    !ownFolder(dir)
  ) {
    return null;
  }
  rmSync(dir, { recursive: true, force: true });
  return dir;
};
