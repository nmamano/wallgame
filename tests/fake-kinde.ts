/**
 * A stand-in for Kinde's Management API, for the tests of the account deletion.
 * Start it before the server's modules load: they read KINDE_DOMAIN then.
 */
export type FakeAnswer = "ok" | "unknown" | "no" | "busy" | "fault" | "silent";

export const startFakeKinde = () => {
  /** The logins that Kinde was asked to delete, in order. */
  const asked: string[] = [];
  /** The next answers; when empty, "ok". "silent" is no answer at all. */
  const answers: FakeAnswer[] = [];
  let givesToken = true;
  /** Runs while a call waits for its answer. */
  let during: (() => Promise<void>) | undefined;
  const statusOf = { ok: 200, unknown: 404, no: 403, busy: 429, fault: 500 };
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/oauth2/token") {
        const form = new URLSearchParams(await request.text());
        const isKey =
          form.get("client_id") === "key" &&
          form.get("client_secret") === "secret" &&
          form.get("audience") === `${url.origin}/api`;
        return givesToken && isKey
          ? Response.json({ access_token: "machine" })
          : Response.json({ error: "invalid_client" }, { status: 401 });
      }
      const isDeletion =
        request.method === "DELETE" &&
        url.pathname === "/api/v1/user" &&
        url.searchParams.get("is_delete_profile") === "true" &&
        request.headers.get("authorization") === "Bearer machine";
      if (!isDeletion) return new Response("not expected", { status: 418 });
      asked.push(url.searchParams.get("id")!);
      await during?.();
      const answer = answers.shift() ?? "ok";
      // The connection breaks: the caller is sent to a port where nobody is.
      if (answer === "silent")
        return Response.redirect("http://127.0.0.1:1/", 307);
      return Response.json({}, { status: statusOf[answer] });
    },
  });
  process.env.NODE_ENV = "test";
  process.env.KINDE_DOMAIN = server.url.origin;
  process.env.KINDE_CLIENT_ID ??= "test-client-id";
  process.env.KINDE_REDIRECT_URI ??= "http://localhost:5173/api/callback";
  process.env.KINDE_M2M_CLIENT_ID = "key";
  process.env.KINDE_M2M_CLIENT_SECRET = "secret";
  return {
    asked,
    answers,
    refuseTokens: (refuse: boolean) => {
      givesToken = !refuse;
    },
    whileItWaits: (use: (() => Promise<void>) | undefined) => {
      during = use;
    },
    reset: () => {
      asked.length = 0;
      answers.length = 0;
      givesToken = true;
      during = undefined;
    },
    stop: () => server.stop(true),
  };
};
