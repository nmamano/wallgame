/**
 * The process entrypoint: build the app, hand it to Bun, bind a port.
 *
 * The app itself lives in app.ts. Keeping the name index.ts is what confines
 * the split to this repo: package.json's `start` and `dev` still name this
 * file, and the Dockerfile runs `start`.
 */

import { createApp } from "./app";
import { loadAppBundle } from "./app-build";
import { loadHtmlShell } from "./routes/html-shell";
import { startSessionMaintenance } from "./games/session-maintenance";
import {
  endGameEngineSessions,
  hasGameConnections,
} from "./routes/game-socket";
import { startBgsJanitor } from "./routes/bgs-janitor";

// Unconditional, where this was gated on `import.meta.main` to keep it away
// from tests. Nothing imports this file for its exports now, and dev is
// unaffected: loadHtmlShell() returns undefined when FRONTEND_URL is set.
const { app, websocket } = createApp({
  htmlShell: loadHtmlShell(),
  appBundle: loadAppBundle(),
});

// Bun.serve rather than a default export, so a port that cannot be bound
// throws here and ends the process before the backstop below is installed.
// It reads PORT as the default export did; under `bun --hot` a second call
// reloads the same server in place.
//
// LISTEN_ADDRESS, which only the `dev` script sets, keeps a dev server on this
// machine. Without it Bun listens on every network, and production needs that:
// its proxy reaches the container from outside. So a setting that someone
// forgets can never take the live site offline.
Bun.serve({
  hostname: process.env.LISTEN_ADDRESS,
  fetch: app.fetch,
  websocket,
});
startSessionMaintenance(hasGameConnections, endGameEngineSessions);
startBgsJanitor();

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
