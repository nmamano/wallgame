/**
 * Serves the built site (frontend/dist) on this computer, for a draft video of
 * a look that is not live yet:
 *
 *   bun run build
 *   bun scripts/game-video/serve-site.ts 4173
 *   render-game-video.mjs --edl FILE --site http://127.0.0.1:4173 --cache DIR
 *
 * It has no API: a lab game's replay is a file, and the page needs no more.
 */
import { join } from "node:path";

const DIST = join(import.meta.dir, "../../frontend/dist");

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.argv[2] ?? 4173),
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/api/")) return new Response("", { status: 404 });
    const file = Bun.file(join(DIST, path));
    return (await file.exists())
      ? new Response(file)
      : new Response(Bun.file(join(DIST, "index.html")));
  },
});
console.log(`the built site is at ${server.url.origin}`);
