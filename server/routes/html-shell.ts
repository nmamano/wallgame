/**
 * Per-route metadata in the FIRST HTTP response.
 *
 * Every page used to serve the identical `<title>Wall Game</title>` and the
 * identical description, and the Open Graph and Twitter tags were all hardcoded
 * to the homepage - so a link to /puzzles previewed as the front page, pointing
 * at the front page. Search engines and link unfurlers read the bytes we send
 * before any JavaScript runs, so this happens on the server.
 *
 * Scope note: this is the first response only. After that the app navigates
 * client-side with no round-trip, so the browser tab keeps whatever title it
 * was given on load. Updating it during client-side navigation belongs with the
 * analytics work, which needs the same router subscription and should not add a
 * second one.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { Hono } from "hono";
import { SITE_ORIGIN } from "./seo";
import { pageHeadForPath, type PageHead } from "./structured-data";
import {
  normalizePath,
  pageMetaForPath,
  type PageMeta,
} from "../../shared/domain/page-metadata";

const SHELL_FILE = "./frontend/dist/index.html";

/**
 * The shared title and description for a path, plus the absolute URL only the
 * server can build. The copy comes from shared/domain/page-metadata so the
 * client sets exactly the same title when it navigates; the origin stays here
 * because it is a deployment fact rather than a shared contract.
 */
export function metaForPath(path: string): PageMeta & { url: string } {
  const normalized = normalizePath(path);

  return {
    ...pageMetaForPath(normalized),
    url: `${SITE_ORIGIN}${normalized}`,
  };
}

/** Between tags, where only these three characters can end the text node. */
function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Inside a double-quoted attribute, which additionally must not be closed. */
function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

type SlotValue = "title" | "description" | "url";

interface Slot {
  /** Offsets of the value itself in the template, exclusive of its delimiters. */
  start: number;
  end: number;
  value: SlotValue;
  escape: (value: string) => string;
}

/**
 * The template split around the nine values we rewrite. Splitting once at
 * startup means a request is a join over constant strings rather than nine
 * regex passes over 4KB, and it makes the "exactly one of each marker" check
 * a parse-time guarantee rather than a per-request hope.
 */
export interface HtmlShell {
  pieces: string[];
  values: { value: SlotValue; escape: (value: string) => string }[];
  /**
   * The CSP source ('sha256-...') of each inline script, which no route
   * rewrites, so one hash holds for every page (content-security-policy.ts).
   */
  inlineScriptHashes: string[];
  /**
   * Where `</head>` sits in the last piece, the one place a page's structured
   * data goes (./structured-data.ts).
   */
  headCloseOffset: number;
  /**
   * Where the app's root element opens in the last piece: just after
   * `<div id="root">`, the one place a page's heading goes.
   */
  rootOpenOffset: number;
}

/** The CSP hash source of each <script> with no src attribute. */
function inlineScriptHashes(template: string): string[] {
  return [
    ...template.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g),
  ].map(
    ([, body]) =>
      `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
  );
}

/**
 * Finds the one tag matching `pattern` and returns where its `attribute` value
 * sits in the template.
 *
 * `pattern` must be bounded by `[^>]*` rather than `[\s\S]*?`: the built shell
 * is not minified, so tags span several lines, and a lazy any-character match
 * would happily run from one tag's opening into a later tag's attribute. `[^>]`
 * crosses newlines but cannot cross a tag boundary.
 *
 * Attribute order does not matter. The pattern allows anything but `>` on
 * either side of the identifying attribute, and the value is then located
 * inside the matched tag rather than by position, so
 * `<meta content="..." name="description">` parses exactly like the other way
 * round. There is a test for it.
 */
function locateAttributeValue(
  template: string,
  label: string,
  pattern: RegExp,
  attribute: string,
): { start: number; end: number } {
  const matches = [...template.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(
      `HTML shell: expected exactly one ${label} in ${SHELL_FILE}, found ${matches.length}. ` +
        `Someone changed the template without updating server/routes/html-shell.ts.`,
    );
  }

  const [tag] = matches[0];
  const opening = new RegExp(`\\s${attribute}="`).exec(tag);
  if (!opening) {
    throw new Error(
      `HTML shell: the ${label} in ${SHELL_FILE} has no ${attribute} attribute.`,
    );
  }

  const start = matches[0].index + opening.index + opening[0].length;
  const end = template.indexOf('"', start);
  if (end === -1) {
    throw new Error(
      `HTML shell: the ${label} in ${SHELL_FILE} has an unterminated ${attribute} attribute.`,
    );
  }

  return { start, end };
}

function locateTitleText(template: string): { start: number; end: number } {
  const matches = [...template.matchAll(/<title>[^<]*<\/title>/g)];
  if (matches.length !== 1) {
    throw new Error(
      `HTML shell: expected exactly one <title> in ${SHELL_FILE}, found ${matches.length}.`,
    );
  }

  const start = matches[0].index + "<title>".length;
  return {
    start,
    end: start + matches[0][0].length - "<title></title>".length,
  };
}

function metaPattern(attribute: string, value: string): RegExp {
  return new RegExp(`<meta[^>]*\\s${attribute}="${value}"[^>]*>`, "g");
}

/**
 * The eight `<meta>` tags whose content is per-page, and which PageMeta value
 * each one carries. `<title>` and the canonical link are handled separately
 * because one substitutes element text and the other an href.
 */
const META_MARKERS: { label: string; pattern: RegExp; value: SlotValue }[] = [
  {
    label: "description",
    pattern: metaPattern("name", "description"),
    value: "description",
  },
  {
    label: "og:title",
    pattern: metaPattern("property", "og:title"),
    value: "title",
  },
  {
    label: "og:description",
    pattern: metaPattern("property", "og:description"),
    value: "description",
  },
  {
    label: "og:url",
    pattern: metaPattern("property", "og:url"),
    value: "url",
  },
  {
    label: "twitter:title",
    pattern: metaPattern("name", "twitter:title"),
    value: "title",
  },
  {
    label: "twitter:description",
    pattern: metaPattern("name", "twitter:description"),
    value: "description",
  },
  {
    label: "twitter:url",
    pattern: metaPattern("name", "twitter:url"),
    value: "url",
  },
];

export function parseHtmlShell(template: string): HtmlShell {
  const slots: Slot[] = [
    {
      ...locateTitleText(template),
      value: "title",
      escape: escapeHtmlText,
    },
    ...META_MARKERS.map(({ label, pattern, value }) => ({
      ...locateAttributeValue(template, `<meta ${label}>`, pattern, "content"),
      value,
      escape: escapeHtmlAttribute,
    })),
    {
      ...locateAttributeValue(
        template,
        "<link rel=canonical>",
        /<link[^>]*\srel="canonical"[^>]*>/g,
        "href",
      ),
      value: "url",
      escape: escapeHtmlAttribute,
    },
  ];

  // Annotated above and sorted here rather than chained: a contextual type does
  // not flow through .sort(), so `value` would widen from SlotValue to string.
  slots.sort((a, b) => a.start - b.start);

  const pieces: string[] = [];
  let cursor = 0;
  for (const slot of slots) {
    pieces.push(template.slice(cursor, slot.start));
    cursor = slot.end;
  }
  pieces.push(template.slice(cursor));

  const headClose = locateHeadClose(template, cursor);
  return {
    pieces,
    values: slots.map(({ value, escape }) => ({ value, escape })),
    inlineScriptHashes: inlineScriptHashes(template),
    headCloseOffset: headClose - cursor,
    rootOpenOffset: locateRootOpen(template, headClose) - cursor,
  };
}

/** The one `</head>`, which must come after every rewritten value. */
function locateHeadClose(template: string, afterLastSlot: number): number {
  const matches = [...template.matchAll(/<\/head>/g)];
  if (matches.length !== 1) {
    throw new Error(
      `HTML shell: expected exactly one </head> in ${SHELL_FILE}, found ${matches.length}.`,
    );
  }
  if (matches[0].index < afterLastSlot) {
    throw new Error(
      `HTML shell: </head> in ${SHELL_FILE} comes before a rewritten value.`,
    );
  }
  return matches[0].index;
}

/**
 * The one `<div id="root">`, the app's mount point, after `</head>`. Other
 * attributes may sit on either side of the id, as with the tags above.
 */
function locateRootOpen(template: string, headClose: number): number {
  const matches = [...template.matchAll(/<div[^>]*\sid="root"[^>]*>/g)];
  if (matches.length !== 1) {
    throw new Error(
      `HTML shell: expected exactly one <div id="root"> in ${SHELL_FILE}, found ${matches.length}.`,
    );
  }
  if (matches[0].index < headClose) {
    throw new Error(
      `HTML shell: <div id="root"> in ${SHELL_FILE} comes before </head>.`,
    );
  }
  return matches[0].index + matches[0][0].length;
}

/**
 * Visually hidden, the usual screen-reader-only rule, as a style attribute
 * because the stylesheet may not have loaded (the CSP allows inline styles,
 * ../content-security-policy.ts).
 */
const HIDDEN_STYLE =
  "position:absolute;width:1px;height:1px;margin:-1px;padding:0;" +
  "overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0";

/**
 * The page's heading for a crawler that does not run JavaScript.
 *
 * Inside the app's root, because React replaces the root's children when it
 * first renders: once the app runs, this element is gone and the page's own
 * heading, with the same text, is the only `<h1>`. Hidden, so the page looks
 * exactly as it did before: until the app runs it shows nothing, as before,
 * and nothing moves when it does.
 */
function headingElement(heading: string): string {
  return `<h1 style="${HIDDEN_STYLE}">${escapeHtmlText(heading)}</h1>`;
}

/**
 * @param head what the page says about itself (./structured-data.ts): its
 * canonical path fills the canonical link, og:url and twitter:url, and its
 * copy fills the title and descriptions. Its structured data goes just before
 * `</head>` and its heading just inside the app's root; when either is absent
 * nothing, not even whitespace, is added in its place.
 */
export function renderPageShell(shell: HtmlShell, head: PageHead): string {
  const meta = { ...head.meta, url: metaForPath(head.canonicalPath).url };

  let html = shell.pieces[0];
  shell.values.forEach(({ value, escape }, index) => {
    html += escape(meta[value]);
    if (index < shell.values.length - 1) html += shell.pieces[index + 1];
  });

  const last = shell.pieces[shell.pieces.length - 1];
  html += last.slice(0, shell.headCloseOffset);
  if (head.structuredData !== undefined) {
    html += `<script type="application/ld+json">${head.structuredData}</script>`;
  }
  html += last.slice(shell.headCloseOffset, shell.rootOpenOffset);
  if (head.heading !== undefined) html += headingElement(head.heading);
  html += last.slice(shell.rootOpenOffset);

  return html;
}

/**
 * Reads and validates the built shell, or explains why there is nothing to
 * read.
 *
 * The two ways the file can be missing are not the same thing. In development
 * vite serves the frontend and this process never answers with HTML at all, so
 * there is nothing to load - FRONTEND_URL, which only the `dev` script sets, is
 * what says so. In production a missing dist is a broken build artifact, and
 * failing to start is much better than serving a site with no metadata and no
 * complaint.
 */
export function loadHtmlShell(): HtmlShell | undefined {
  if (process.env.FRONTEND_URL) return undefined;

  if (!existsSync(SHELL_FILE)) {
    throw new Error(
      `HTML shell: ${SHELL_FILE} does not exist. The frontend was not built, ` +
        `so there is nothing to serve. Run 'bun run build'.`,
    );
  }

  return parseHtmlShell(readFileSync(SHELL_FILE, "utf8"));
}

/**
 * Whether a path is a page a visitor navigates to, as opposed to a file the
 * page then asks for. Every app route is extensionless and every asset has an
 * extension, so the last path segment answers it.
 *
 * This exists because of a bug the unit tests structurally cannot catch. The
 * handler originally sat after the static-file handler, on the reasoning that
 * real files should win - but Hono's static handler resolves `/` to
 * `dist/index.html` as a directory index, so the homepage, the single most
 * important page on the site, was served untransformed. No test saw it: the
 * suite runs before the build, so in a test there is no dist for the static
 * handler to find and everything falls through correctly. It took serving the
 * real built site to see it.
 */
export function isNavigablePath(path: string): boolean {
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  return !lastSegment.includes(".");
}

/**
 * Ordinary play/replay pages stay shareable but are excluded from search.
 * Crawlers must be allowed to fetch them to read this directive; robots.txt
 * alone can leave a URL indexed without its page content.
 */
export function shouldNoIndex(path: string): boolean {
  return normalizePath(path).startsWith("/game/");
}

export const registerHtmlShell = (app: Hono, shell: HtmlShell) => {
  app.get("*", async (c, next) => {
    if (!isNavigablePath(c.req.path)) return next();

    const headers: Record<string, string> = {
      "Content-Type": "text/html; charset=UTF-8",
      // Checked again on each visit: after a deploy the page names the new
      // hashed assets (server/app.ts keeps those a year).
      "Cache-Control": "no-cache",
    };
    if (shouldNoIndex(c.req.path)) {
      headers["X-Robots-Tag"] = "noindex, follow";
    }

    const head = await pageHeadForPath(c.req.path);
    return c.body(renderPageShell(shell, head), 200, headers);
  });
};
