/**
 * The Content-Security-Policy of every HTML page (task 3c8fd31c, 2026-11-17).
 *
 * If a bad script ever runs on wallgame.io (a hijacked tag, a compromised
 * dependency in the bundle), this policy keeps it from loading more code or
 * sending data to any host the site does not use. It lists what the site
 * really loads, read from the code and the built shell on 2026-11-17:
 *
 * - Scripts: the bundle ('self'), the shell's one inline script (by its hash,
 *   computed from the shell the server serves, so it cannot drift), and
 *   Google Analytics' gtag.js. No eval.
 * - Connections: the API and the game sockets on this host, and Google
 *   Analytics' collection endpoints (Google's own CSP list for GA4).
 * - Styles: 'unsafe-inline', because the shell has an inline <style> and the
 *   app sets style attributes. A style cannot run code.
 * - Fonts, sounds, music, images and the manifest are self-hosted. The build
 *   inlines the smallest font files as data: URLs.
 * - No eval: the app turns off Zod's eval probe (frontend/src/main.tsx).
 * - Forms: the site's profile page posts to /api/logout, which redirects to
 *   Kinde, and Chrome checks form-action on that redirect too. The phone apps
 *   have no form that leaves the page.
 * - Frames: a game portal frames https://wallgame.io/?embedded=1 (CrazyGames,
 *   task 8fe7c08e). A new portal needs its host here before it can frame the
 *   site.
 */

import { createHash } from "node:crypto";

/**
 * Enforced: a browser refuses what the policy does not list. The same policy
 * ran report-only from 2026-11-17 to 2026-11-19 with 0 violations in the
 * production console checks (phase 1).
 */
export const CSP_HEADER = "Content-Security-Policy";

/** The host that serves the Kinde sign-in and sign-out pages. */
const KINDE_ORIGIN = "https://wallgame.kinde.com";

/** The game portals that may frame the site. */
const FRAME_ANCESTORS = ["https://crazygames.com", "https://*.crazygames.com"];

/** The CSP hash source of each <script> with no src attribute. */
export function inlineScriptHashes(template: string): string[] {
  return [
    ...template.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g),
  ].map(
    ([, body]) =>
      `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
  );
}

/** What differs between the site's page and the phone apps' page. */
interface Sources {
  scripts: string[];
  connections: string[];
  images: string[];
  forms: string[];
}

const policy = (from: Sources): string[] => [
  "default-src 'self'",
  ["script-src 'self'", ...from.scripts].join(" "),
  ["connect-src 'self'", ...from.connections].join(" "),
  ["img-src 'self' data:", ...from.images].join(" "),
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  ["form-action 'self'", ...from.forms].join(" "),
];

/**
 * The policy, given the sha256 sources ('sha256-...') of the shell's inline
 * scripts.
 */
export const contentSecurityPolicy = (inlineScriptHashes: string[]): string =>
  [
    ...policy({
      scripts: [...inlineScriptHashes, "https://*.googletagmanager.com"],
      connections: [
        "wss://wallgame.io",
        "https://*.google-analytics.com",
        "https://*.analytics.google.com",
        "https://*.googletagmanager.com",
      ],
      images: [
        "https://*.google-analytics.com",
        "https://*.googletagmanager.com",
      ],
      forms: [KINDE_ORIGIN],
    }),
    `frame-ancestors 'self' ${FRAME_ANCESTORS.join(" ")}`,
  ].join("; ");

/**
 * The same for the page of the phone apps, as a tag in the page: its files come
 * from the phone, so no server sends a header (mobile/build-app.ts). The app asks
 * our server, `server`, under its full address, and it has no Google. A tag cannot
 * say who may frame the page.
 *
 * A policy that is too strict leaves a white page. The updater then goes back to
 * the build before (mobile/web/app-start.ts), and this file is on the list
 * mobile/start-depends-on.txt, so the phone tests see each change of it.
 */
export const appContentSecurityPolicy = (
  server: string,
  inlineScriptHashes: string[],
): string =>
  policy({
    scripts: inlineScriptHashes,
    connections: [server, server.replace(/^http/, "ws")],
    images: [],
    forms: [],
  }).join("; ");
