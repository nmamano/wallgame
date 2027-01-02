/**
 * The process entrypoint: build the app, hand it to Bun, bind a port.
 *
 * The app itself lives in app.ts. Keeping the name index.ts is what confines
 * the split to this repo: package.json's `start` and `dev` still name this
 * file, and the Dockerfile runs `start`.
 */

import { loadDeletedLogins, sweepDeletions } from "./account-deletion";
import { createApp } from "./app";
import { loadAppBundle } from "./app-build";
import { sweepNameReports } from "./name-reports";
import { loadHtmlShell } from "./routes/html-shell";
import {
  startSessionMaintenance,
  startUnjoinedRematchCheck,
} from "./games/session-maintenance";
import {
  endGameEngineSessions,
  hasGameConnections,
} from "./routes/game-socket";
import { startBgsJanitor } from "./routes/bgs-janitor";
import { startSweep } from "./sweep";

// Unconditional, where this was gated on `import.meta.main` to keep it away
// from tests. Nothing imports this file for its exports now, and dev is
// unaffected: loadHtmlShell() returns undefined when FRONTEND_URL is set.
const { app, websocket } = createApp({
  htmlShell: loadHtmlShell(),
  appBundle: loadAppBundle(),
});

// Before the first request: a server that does not know the deleted logins would
// let them in, or would have to take every player for a guest. The database can
// be slower than this process after a reboot, so it gets a minute. Then the
// process ends, and the container starts it again.
const DATABASE_TRIES = 12;
for (let attempt = 1; ; attempt++) {
  try {
    await loadDeletedLogins();
    break;
  } catch (error) {
    console.error(
      `[start] cannot read the deleted logins (${attempt}/${DATABASE_TRIES})`,
      error,
    );
    if (attempt === DATABASE_TRIES) process.exit(1);
    await Bun.sleep(5000);
  }
}

// Bun.serve rather than a default export, so a port that cannot be bound
// throws here and ends the process before the backstop below is installed.
// It reads PORT as the default export did; under `bun --hot` a second call
// reloads the same server in place.
//
// LISTEN_ADDRESS, which only the `dev` script sets, keeps a dev server on this
// machine. Without it Bun listens on every network, and production needs that:
// its proxy reaches the container from outside. So a setting that someone
// forgets can never take the live site offline.
//
// Without idleTimeout, Bun drops a request that has no answer after 10 seconds.
// The handler goes on, but nobody hears it, and the proxy then sends a GET a
// second time. The longest wait of our own is 30 seconds, for the database. A
// websocket does not use this limit: it has its own.
Bun.serve({
  hostname: process.env.LISTEN_ADDRESS,
  idleTimeout: 60,
  fetch: app.fetch,
  websocket,
});
startSessionMaintenance(hasGameConnections, endGameEngineSessions);
startUnjoinedRematchCheck();
startBgsJanitor();
startSweep("account-deletion", () => sweepDeletions());
startSweep("name-reports", () => sweepNameReports());

// A backstop, installed only once the server serves: Bun ends the process on
// an uncaught error or an unhandled rejection, and with it every game in
// memory. One bad request must cost at most its own socket, so these log and
// keep serving. A failure before this point still ends the process, so the
// container restarts rather than staying up with no listener. The handlers
// that can fail catch their own errors first; a line here is a bug to fix.
process.on("unhandledRejection", (reason) => {
  console.error("[process] unhandled rejection", reason);
});
process.on("uncaughtException", (error) => {
  console.error("[process] uncaught exception", error);
});

console.log("Server is running");
