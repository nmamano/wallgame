/**
 * The Chrome that the strips, the storyboard and their tests start through
 * Playwright. CHROME_PATH names another one, as in scripts/browser-harness: the
 * machine of scripts/full-check.sh keeps its Chrome away from the usual place,
 * because other tests there must not find it.
 */
export const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
