/**
 * Board 299b63c8: the `<h1>` in a page's first response (server/routes/
 * html-shell.ts) and the heading the page renders once the app runs come from
 * one table, PAGE_HEADINGS, so a crawler and a visitor read the same heading.
 *
 * Read from the source rather than rendered: the suite has no DOM, and the
 * rule being pinned is "this page takes its heading from the table", which
 * the source states directly. A page that goes back to a literal heading, or
 * renders a second <h1>, fails here.
 */

import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { PAGE_HEADINGS } from "../shared/domain/page-metadata";

type HeadedPath = keyof typeof PAGE_HEADINGS;

const source = (file: string) =>
  readFileSync(new URL(`../frontend/src/${file}`, import.meta.url), "utf8");

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The pages that render the heading in their own <h1>. */
const OWN_HEADING: Partial<Record<HeadedPath, string>> = {
  "/puzzles": "routes/puzzles.index.tsx",
  "/learn": "routes/learn.tsx",
  "/ranking": "routes/ranking.tsx",
  "/live-games": "routes/live-games.tsx",
  "/past-games": "routes/past-games.tsx",
  "/study-board": "routes/study-board.tsx",
};

/** The prose pages, whose <h1> is MarkdownPage's `title`. */
const MARKDOWN_PAGE: Partial<Record<HeadedPath, string>> = {
  "/about": "routes/about.tsx",
  "/privacy": "routes/privacy.tsx",
  "/terms": "routes/terms.tsx",
};

describe("a page's heading and its first-response <h1>", () => {
  it("covers every page in the table", () => {
    const covered = [
      ...Object.keys(OWN_HEADING),
      ...Object.keys(MARKDOWN_PAGE),
      "/play",
    ].sort();
    expect(covered).toEqual(Object.keys(PAGE_HEADINGS).sort());
  });

  for (const [path, file] of Object.entries(OWN_HEADING)) {
    it(`${path} renders its one <h1> from the table`, () => {
      const text = source(file);
      expect(text.match(/<h1\b/g)).toHaveLength(1);
      expect(text).toMatch(
        new RegExp(
          `<h1[^>]*>\\s*\\{PAGE_HEADINGS\\["${escape(path)}"\\]\\}\\s*</h1>`,
        ),
      );
    });
  }

  it("MarkdownPage renders its title as its one <h1>", () => {
    const text = source("components/markdown-page.tsx");
    expect(text.match(/<h1\b/g)).toHaveLength(1);
    expect(text).toMatch(/<h1[^>]*>\s*\{title\}\s*<\/h1>/);
  });

  for (const [path, file] of Object.entries(MARKDOWN_PAGE)) {
    it(`${path} passes the table's heading as its title`, () => {
      expect(source(file)).toContain(`title={PAGE_HEADINGS["${path}"]}`);
    });
  }

  it("/play shows no heading, and its <h1> is the label of its nav button", () => {
    expect(source("routes/play.tsx")).not.toMatch(/<h1\b/);
    expect(source("components/navigation.tsx")).toContain(
      `{ label: "${PAGE_HEADINGS["/play"]}", href: "/play" }`,
    );
  });
});
