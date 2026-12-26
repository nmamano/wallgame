/**
 * The updater proof's server. It has the two addresses that our server will
 * have, and three for the test:
 *
 *   bun mobile/test/update-server.ts 4174
 *
 *   /app/build.json    the build that the server runs now
 *   /app/files/<name>  one file of it
 *   /test/use/<build>  run this build from now on, with an empty log; "none":
 *                      answer nothing
 *   /test/log          what the app asked since then, one line for each request
 *   /test/ids          each build's id by its name; "store" is the app's own
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, normalize } from "node:path";

const BUILDS = join(import.meta.dirname, "../test-builds");
const STORE = join(import.meta.dirname, "../dist");
const idOf = (folder: string) => {
  const text = readFileSync(join(folder, "build.json"), "utf8");
  return (JSON.parse(text) as { id: string }).id;
};
const ids: Record<string, string> = { store: idOf(STORE) };
for (const name of readdirSync(BUILDS)) ids[name] = idOf(join(BUILDS, name));

let build = "none";
let log: string[] = [];
const ALLOW = { "Access-Control-Allow-Origin": "*" };

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.argv[2] ?? 4174),
  fetch(request) {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.pathname);
    if (path.startsWith("/test/use/")) {
      build = path.slice("/test/use/".length);
      log = [];
      if (build !== "none" && !(build in ids))
        return new Response("no such build", { status: 400 });
      return new Response("ok");
    }
    if (path === "/test/log") return new Response(log.join("\n"));
    if (path === "/test/ids") return Response.json(ids);
    if (path === "/origin") {
      const { headers, method } = request;
      console.log(
        "ORIGIN",
        method,
        url.search.slice(1),
        JSON.stringify(headers.get("origin")),
        `cookie=${headers.has("cookie")}`,
        `authorization=${headers.has("authorization")}`,
        `upgrade=${headers.get("upgrade") ?? "no"}`,
      );
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": headers.get("origin") ?? "none",
          "Access-Control-Allow-Headers": "Authorization,Content-Type",
        },
      });
    }
    log.push(path + url.search);
    console.log(new Date().toISOString(), build, path + url.search);
    if (build === "none" || !path.startsWith("/app/"))
      return new Response("", { status: 503, headers: ALLOW });
    const name = normalize(path.slice("/app/".length)).replace(/^files\//, "");
    return new Response(Bun.file(join(BUILDS, build, name)), {
      headers: ALLOW,
    });
  },
});
console.log(`the update server is at ${server.url.origin}`);
