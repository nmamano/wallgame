/* eslint-disable */
/**
 * PROBE, not for main (board task e30394e6): which cookies does Safari bring back from another site?
 * Our server sets a cookie (HttpOnly, SameSite=Lax) in the redirect to the sign-up form, and needs it when the player returns.
 *   A = our site, B = the form's site. A sets the cookies in a redirect to B, B sends the browser back to A, A notes the names it got.
 * One address starts a chain of all cases, so nobody has to tap. The result: http://localhost:5180/result
 */
const http = "http://localhost:5180";
const A = "https://a.127.0.0.1.nip.io:5443";
const B = "https://b.127.0.0.1.sslip.io:5443";
const cases = [
  // name, our site, the form's site
  ["ours http localhost, form https (as in the first test)", http, B],
  ["ours https, form https (as on the live site)", A, B],
] as const;
const ways = ["link", "form post, then a redirect", "script"] as const;
const all = cases.flatMap((c) => ways.map((way) => [...c, way] as const));
const got = new Map<string, string>();

const page = (body: string) =>
  new Response(`<!doctype html><title>cookies</title><body>${body}`, {
    headers: { "Content-Type": "text/html" },
  });
const to = (address: string, cookies: string[] = []) => {
  const headers = new Headers({ Location: address });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
};
Bun.serve({
  port: 5180,
  hostname: "localhost",
  async fetch(r) {
    const u = new URL(r.url);
    const run = u.searchParams.get("run") ?? "x";
    const n = Number(u.searchParams.get("n") ?? 0);
    // The player leaves Safari on the form's page and comes back later. "memory"
    // is like our state cookie (no lifetime), "kept" has 30 minutes.
    if (u.pathname === "/leave") {
      const ours = u.searchParams.get("https") ? A : http;
      const id = run;
      const secure = ours === A ? "; Secure" : "";
      return to(`${B}/hold?run=${run}${ours === A ? "&https=1" : ""}`, [
        `memory${id}=1; Path=/; HttpOnly; SameSite=Lax${secure}`,
        `kept${id}=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800${secure}`,
      ]);
    }
    if (u.pathname === "/hold") {
      const ours = u.searchParams.get("https") ? A : http;
      return page(
        `<a href="${ours}/return?run=${run}" style="display:block;margin:120px 20px;padding:40px;font-size:30px">GO BACK</a>`,
      );
    }
    if (u.pathname === "/return") {
      const names = (r.headers.get("cookie") ?? "")
        .split(/;\s*/)
        .map((c) => c.split("=")[0]!)
        .filter((c) => c.endsWith(run))
        .map((c) => c.slice(0, -run.length));
      got.set(run, `came back with: ${names.join(", ") || "NO COOKIE"}`);
      return page("RETURNED");
    }
    if (u.pathname === "/result")
      return new Response(
        [...got].map(([k, v]) => `${k}: ${v}`).join("\n") || "nothing yet",
      );
    const it = all[n];
    if (!it) return page("END");
    const [name, ours, form, way] = it;
    const secure = ours.startsWith("https") ? "; Secure" : "";
    const id = `${run}${n}`;
    if (u.pathname === "/start")
      return to(`${form}/form?run=${run}&n=${n}`, [
        `lax${id}=1; Path=/; HttpOnly; SameSite=Lax${secure}`,
        `plain${id}=1; Path=/; HttpOnly${secure}`,
        ...(secure
          ? [`none${id}=1; Path=/; HttpOnly; SameSite=None; Secure`]
          : []),
      ]);
    if (u.pathname === "/form") {
      const back = `${ours}/callback?run=${run}&n=${n}`;
      if (r.method === "POST") return to(back);
      if (way === "link")
        return page(
          `<a id=x href="${back}">back</a><script>setTimeout(() => x.click(), 700)</script>`,
        );
      if (way === "script")
        return page(
          `<script>setTimeout(() => { location.href = ${JSON.stringify(back)} }, 700)</script>`,
        );
      return page(
        `<form id=x method=post action="/form?run=${run}&n=${n}"></form><script>setTimeout(() => x.submit(), 700)</script>`,
      );
    }
    if (u.pathname === "/callback") {
      const names = (r.headers.get("cookie") ?? "")
        .split(/;\s*/)
        .map((c) => c.split("=")[0]!)
        .filter((c) => c.endsWith(id))
        .map((c) => c.slice(0, -id.length));
      got.set(
        `${run} | ${name} | ${way}`,
        `came back with: ${names.join(", ") || "NO COOKIE"}`,
      );
      const next = all[n + 1];
      return next ? to(`${next[1]}/start?run=${run}&n=${n + 1}`) : page("END");
    }
    return page("?");
  },
});
console.log("ready");
