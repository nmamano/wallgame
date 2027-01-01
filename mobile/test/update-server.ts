/**
 * The updater proof's server. It has the addresses of ours that the proof needs,
 * and three for the test:
 *
 *   bun mobile/test/update-server.ts 4174
 *
 *   /app/build.json    the build that the server runs now
 *   /app/files/<hash>/<name>   one file of it
 *   /api/..., /ws/...  refused to an app with another build, as our server does
 *                      (server/app-build.ts); else made-up-api.ts
 *   /test/use/<build>  run this build from now on, with an empty log; "store":
 *                      the app's own; "none": answer nothing
 *   /test/log          what the app asked since then, one line for each request
 *   /test/ids          each build's id by its name; "store" is the app's own
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, normalize } from "node:path";
import {
  APP_BUILD_HEADER,
  APP_BUILD_PARAM,
  UPDATE_NEEDED,
  UPDATE_NEEDED_CLOSE_CODE,
} from "../../shared/contracts/app-build.ts";
import { madeUpAnswer } from "./made-up-api.ts";

const BUILDS = join(import.meta.dirname, "../test-builds");
const STORE = join(import.meta.dirname, "../dist");
const idOf = (folder: string) => {
  const text = readFileSync(join(folder, "build.json"), "utf8");
  return (JSON.parse(text) as { id: string }).id;
};
const folderOf = (name: string) =>
  name === "store" ? STORE : join(BUILDS, name);
const ids: Record<string, string> = {};
for (const name of ["store", ...readdirSync(BUILDS)])
  ids[name] = idOf(folderOf(name));

let build = "none";
let log: string[] = [];
const ALLOW = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": `Content-Type, ${APP_BUILD_HEADER}`,
};
const noServer = () => new Response("", { status: 503, headers: ALLOW });

const answerApi = (request: Request, path: string) => {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: ALLOW });
  const isRight = request.headers.get(APP_BUILD_HEADER) === ids[build];
  if (!isRight && path !== "/api/me")
    return Response.json(
      {
        code: UPDATE_NEEDED,
        error: "This needs the new version of the app.",
      },
      { status: 409, headers: ALLOW },
    );
  const answer = madeUpAnswer(path);
  return answer ? Response.json(answer, { headers: ALLOW }) : noServer();
};

const server = Bun.serve<{ isRight: boolean }>({
  hostname: "127.0.0.1",
  port: Number(process.argv[2] ?? 4174),
  websocket: {
    open(socket) {
      if (!socket.data.isRight) socket.close(UPDATE_NEEDED_CLOSE_CODE);
    },
    message: () => undefined,
  },
  fetch(request, server) {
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
    log.push(path + url.search);
    console.log(new Date().toISOString(), build, path + url.search);
    if (build === "none") return noServer();
    if (path.startsWith("/api/")) return answerApi(request, path);
    if (path.startsWith("/ws/")) {
      const isRight = url.searchParams.get(APP_BUILD_PARAM) === ids[build];
      if (server.upgrade(request, { data: { isRight } })) return;
    }
    if (!path.startsWith("/app/")) return noServer();
    // Not a look at the hash: for "wrong-hash" it does not fit the file.
    const name = normalize(path.slice("/app/".length)).replace(
      /^files\/\w+\//,
      "",
    );
    return new Response(Bun.file(join(folderOf(build), name)), {
      headers: ALLOW,
    });
  },
});
console.log(`the update server is at ${server.url.origin}`);
