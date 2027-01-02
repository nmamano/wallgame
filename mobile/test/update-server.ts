/**
 * The updater proof's server. It has the addresses of ours that the proof needs,
 * and three for the test:
 *
 *   bun mobile/test/update-server.ts 4174
 *
 *   /app/build.json    the build that the server runs now
 *   /app/files/<hash>/<name>   one file of it
 *   /api/..., /ws/...  refused to an app with another build, as our server does
 *                      (server/app-build.ts); else made-up-login.ts and
 *                      made-up-api.ts
 *   /api/app/login     the sign-in window's page: one link, in place of Kinde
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
import { makeLoginServer } from "./made-up-login.ts";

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
  "Access-Control-Allow-Headers": `Authorization, Content-Type, ${APP_BUILD_HEADER}`,
};
const logins = makeLoginServer();
const noServer = () => new Response("", { status: 503, headers: ALLOW });

/**
 * Android's emulator can be told that our app owns our address. An iPhone's simulator
 * cannot, so there the test's app has a scheme of its own (PhoneLogin.swift).
 */
const signInPage = (request: Request, url: URL) => {
  const code = logins.codeFor(url.searchParams.get("challenge") ?? "");
  const isAndroid = /android/i.test(request.headers.get("User-Agent") ?? "");
  const scheme = isAndroid ? "https" : "io.wallgame.app.test";
  return new Response(
    `<!doctype html><meta name="viewport" content="width=device-width"><title>Sign in</title>
<p style="margin-top:200px;text-align:center;font-size:40px"><a href="${scheme}://wallgame.io/app/auth?code=${code}">I am Emmy</a></p>`,
    { headers: { "Content-Type": "text/html" } },
  );
};

const answerApi = async (request: Request, url: URL, path: string) => {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: ALLOW });
  if (path === "/api/app/login") return signInPage(request, url);
  const body = await request.text();
  const authorization = request.headers.get("Authorization");
  const answerOfLogin = () => {
    const mine = logins.answer(path, authorization, body);
    if (!mine) return;
    const { status } = mine;
    return mine.body === undefined
      ? new Response(null, { status, headers: ALLOW })
      : Response.json(mine.body, { status, headers: ALLOW });
  };
  if (path.startsWith("/api/app/")) return answerOfLogin() ?? noServer();
  const isRight = request.headers.get(APP_BUILD_HEADER) === ids[build];
  if (!isRight && path !== "/api/me")
    return Response.json(
      {
        code: UPDATE_NEEDED,
        error: "This needs the new version of the app.",
      },
      { status: 409, headers: ALLOW },
    );
  const mine = answerOfLogin();
  if (mine) return mine;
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
    if (path.startsWith("/api/")) return answerApi(request, url, path);
    if (path.startsWith("/ws/")) {
      const isRight = url.searchParams.get(APP_BUILD_PARAM) === ids[build];
      if (logins.takeTicket(url.searchParams.get("ticket")))
        log.push("a good ticket");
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
