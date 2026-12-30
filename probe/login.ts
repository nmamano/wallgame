/* eslint-disable */
/**
 * PROBE, not for main (board task 91d2ba09): is a player still signed in after Safari has ended?
 *   DATABASE_URL=... bun probe/login.ts     (after `bun run migrate`; frontend/dist/index.html must exist)
 * Port 5173: the real server. Port 5190: a stand-in for Kinde with good keys. It signs everybody in at once, without a form.
 * Port 5174 /asked: what the stand-in was asked for.
 */
import { exportJWK, generateKeyPair, SignJWT } from "jose";
const base = "http://localhost:5173";
const keys = await generateKeyPair("RS256");
const jwk = {
  ...(await exportJWK(keys.publicKey)),
  alg: "RS256",
  kid: "k",
  use: "sig",
};
const asked: string[] = [];
const token = (seconds: number) =>
  new SignJWT({ sub: "kp_player" })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuedAt(0)
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .sign(keys.privateKey);
Bun.serve({
  port: 5190,
  hostname: "localhost",
  async fetch(r) {
    const u = new URL(r.url);
    if (u.pathname.endsWith("jwks.json")) return Response.json({ keys: [jwk] });
    if (u.pathname === "/oauth2/auth") {
      asked.push("sign-in");
      const back = new URL(u.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", "good");
      back.searchParams.set("state", u.searchParams.get("state")!);
      return Response.redirect(back.href, 302);
    }
    if (u.pathname === "/oauth2/token") {
      const kind = new URLSearchParams(await r.text()).get("grant_type")!;
      asked.push(kind);
      return Response.json({
        access_token: await token(3600),
        id_token: await token(3600),
        refresh_token: `key-${asked.length}`,
      });
    }
    if (u.pathname.endsWith("user_profile"))
      return Response.json({ id: "kp_player" });
    if (u.pathname === "/logout")
      return Response.redirect(u.searchParams.get("redirect") ?? base, 302);
    return new Response("", { status: 404 });
  },
});
Bun.spawn(["bun", "server/index.ts"], {
  cwd: new URL("..", import.meta.url).pathname,
  stdout: "inherit",
  stderr: "inherit",
  env: {
    ...process.env,
    FRONTEND_URL: undefined,
    PORT: "5173",
    LISTEN_ADDRESS: "localhost",
    KINDE_DOMAIN: "http://localhost:5190",
    KINDE_CLIENT_ID: "a".repeat(32),
    KINDE_CLIENT_SECRET: "a".repeat(45),
    KINDE_REDIRECT_URI: `${base}/api/callback`,
    KINDE_LOGOUT_REDIRECT_URI: base,
  },
});
for (let n = 0; n < 300; n++) {
  if (await fetch(`${base}/api/games/drain`).catch(() => null)) break;
  await Bun.sleep(100);
}
Bun.serve({
  port: 5174,
  hostname: "localhost",
  fetch: () => new Response(asked.join(" | ")),
});
console.log("ready");
