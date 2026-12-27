/**
 * A stand-in for Kinde's Management API, for the tests of the account deletion.
 * Start it before the server's modules load: they read KINDE_DOMAIN then.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";

export type FakeAnswer =
  | "ok"
  | "unknown"
  | "no"
  | "moved"
  | "busy"
  | "fault"
  | "silent";

/** Word for word what Kinde says (measured in its test area, 2026-12-26). */
const UNKNOWN_USER = {
  errors: [{ code: "USER_INVALID", message: "Invalid user id" }],
};

export const startFakeKinde = () => {
  /** The logins that Kinde was asked to delete, in order. */
  const asked: string[] = [];
  /** The next answers; when empty, "ok". "silent" is no answer at all. */
  const answers: FakeAnswer[] = [];
  let tokens: "given" | "refused" | "moved" = "given";
  /** Runs while a call waits for its answer. */
  let during: (() => Promise<void>) | undefined;
  const statusOf = {
    ok: 200,
    unknown: 400,
    no: 403,
    moved: 307,
    busy: 429,
    fault: 500,
  };
  // Not Bun.serve: it cannot break a connection without an answer.
  const server = createServer((request, response) => {
    const url = new URL(request.url!, origin);
    const say = (status: number, body: object = {}) => {
      // Only a redirect uses it. Everything there says yes.
      response.writeHead(status, { location: `/elsewhere${url.pathname}` });
      response.end(JSON.stringify(body));
    };
    const answer = async () => {
      if (url.pathname.startsWith("/elsewhere"))
        return say(200, { access_token: "machine" });
      if (url.pathname === "/oauth2/token") {
        const form = new URLSearchParams(await text(request));
        const isKey =
          form.get("client_id") === "key" &&
          form.get("client_secret") === "secret" &&
          form.get("audience") === `${origin}/api`;
        if (tokens === "moved") return say(307);
        return tokens === "given" && isKey
          ? say(200, { access_token: "machine" })
          : say(401, { error: "invalid_client" });
      }
      const isDeletion =
        request.method === "DELETE" &&
        url.pathname === "/api/v1/user" &&
        url.searchParams.get("is_delete_profile") === "true" &&
        request.headers.authorization === "Bearer machine";
      if (!isDeletion) return say(418);
      asked.push(url.searchParams.get("id")!);
      await during?.();
      const next = answers.shift() ?? "ok";
      if (next === "silent") request.socket.destroy();
      else say(statusOf[next], next === "unknown" ? UNKNOWN_USER : {});
    };
    void answer();
  }).listen(0, "127.0.0.1");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.NODE_ENV = "test";
  process.env.KINDE_DOMAIN = origin;
  process.env.KINDE_CLIENT_ID ??= "test-client-id";
  process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";
  process.env.KINDE_M2M_CLIENT_ID = "key";
  process.env.KINDE_M2M_CLIENT_SECRET = "secret";
  return {
    asked,
    answers,
    setTokens: (use: typeof tokens) => {
      tokens = use;
    },
    whileItWaits: (use: (() => Promise<void>) | undefined) => {
      during = use;
    },
    reset: () => {
      asked.length = 0;
      answers.length = 0;
      tokens = "given";
      during = undefined;
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
};
