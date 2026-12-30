/* eslint-disable */
/**
 * PROBE, not for main (board task e30394e6): what an iPhone does between "Save my win" and the account.
 *   DATABASE_URL=... FORM=https://... CLIENT=... bun probe/helper.ts     (after `bun run migrate` and a build of the site)
 * Port 5173: the real server; its sign-up goes to Kinde's test area. There is no secret here, so the last step, the exchange of the login
 * code, fails: a line "GET /api/callback" is the proof that the form was finished.
 * Port 5174, for the test: /new makes a game that waits for the friend's resignation, /resign ends it, /mail?name= gives the code of an email,
 * /asked says which sign-up addresses were asked for.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { moveFromStandardNotation } from "../shared/domain/standard-notation";

const base = "http://localhost:5173";
const root = new URL("..", import.meta.url).pathname;
process.chdir(root);
const asked: string[] = [];
const server = Bun.spawn(["bun", "server/index.ts"], {
  stdout: "pipe",
  stderr: "inherit",
  env: {
    ...process.env,
    FRONTEND_URL: undefined,
    PORT: "5173",
    LISTEN_ADDRESS: "localhost",
    KINDE_DOMAIN: process.env.FORM,
    KINDE_CLIENT_ID: process.env.CLIENT,
    KINDE_CLIENT_SECRET: "a".repeat(45),
    KINDE_REDIRECT_URI: `${base}/api/callback`,
    KINDE_LOGOUT_REDIRECT_URI: base,
  },
});
void (async () => {
  let rest = "";
  for await (const part of server.stdout.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + part).split("\n");
    rest = lines.pop()!;
    for (const raw of lines) {
      const line = raw.replace(/\u001b\[\d+m/g, "");
      const path =
        /--> GET (\/api\/(?:register|login|callback))\S* \D*(\d{3})/.exec(line);
      if (path) asked.push(`${path[1]} ${path[2]}`);
      if (/^\[auth\]/.test(line)) asked.push(line.slice(0, 120));
    }
  }
})();
for (let n = 0; ; n++) {
  if (await fetch(`${base}/api/games/drain`).catch(() => null)) break;
  if (n === 300) throw new Error("the server did not start");
  await Bun.sleep(100);
}

const post = async (path: string, body: unknown) =>
  (await (
    await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  ).json()) as any;
const seat = (id: string, token: string) =>
  new Promise<any>((ok, no) => {
    const ws = new WebSocket(
      `ws://localhost:5173/ws/games/${id}?token=${token}`,
      { headers: { Origin: base } } as any,
    );
    const got: any[] = [];
    ws.onmessage = (m) => got.push(JSON.parse(String(m.data)));
    ws.onerror = no;
    const count = async (n: number) => {
      for (let i = 0; i < 100; i++) {
        const m = got.find(
          (x) => x.type === "state" && x.state.moveCount === n,
        );
        if (m) return m;
        await Bun.sleep(50);
      }
      throw new Error("no such state");
    };
    ws.onopen = () =>
      ok({
        count,
        close: () => ws.close(),
        send: (m: unknown) => ws.send(JSON.stringify(m)),
      });
  });
let friend: any = null;
/** Two moves are played, so that the resignation is a win. The page of the game gets its seat from a small page on the same site. */
const newGame = async () => {
  const config = {
    timeControl: { initialSeconds: 600, incrementSeconds: 0, preset: "rapid" },
    variant: "standard",
    randomStart: false,
    rated: false,
    boardWidth: 8,
    boardHeight: 8,
  };
  const g = await post("/api/games", {
    config,
    matchType: "friend",
    hostIsPlayer1: true,
  });
  const j = await post(`/api/games/${g.gameId}/join`, {});
  const me = await seat(g.gameId, g.socketToken);
  friend = await seat(g.gameId, j.socketToken);
  const move = async (who: any, notation: string, n: number) => {
    const s = await who.count(n);
    who.send({
      type: "submit-move",
      positionId: s.state.positionId,
      move: moveFromStandardNotation(notation, 8),
    });
  };
  await move(me, ">d4", 0);
  await move(friend, ">e5", 1);
  await friend.count(2);
  me.close();
  const handshake = {
    gameId: g.gameId,
    token: g.hostToken ?? g.token,
    socketToken: g.socketToken,
    role: "host",
    playerId: 1,
    shareUrl: g.shareUrl,
  };
  mkdirSync("frontend/dist/probe", { recursive: true });
  writeFileSync(
    `frontend/dist/probe/${g.gameId}.js`,
    `sessionStorage.setItem("game-handshake:${g.gameId}", ${JSON.stringify(JSON.stringify(handshake))}); location.replace("/game/${g.gameId}");`,
  );
  writeFileSync(
    `frontend/dist/probe/${g.gameId}.html`,
    `<!doctype html><title>start</title><script src="/probe/${g.gameId}.js"></script>`,
  );
  return `${base}/probe/${g.gameId}.html`;
};
const gql = async (query: string) =>
  (await (
    await fetch("https://api.maildrop.cc/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    })
  ).json()) as any;
let mailLog = "";
const mailCode = async (name: string) => {
  const start = Date.now();
  for (let i = 0; i < 50; i++) {
    mailLog = `asked ${i + 1} times in ${Math.round((Date.now() - start) / 1000)} s`;
    const m = (await gql(`{ inbox(mailbox: "${name}") { id subject } }`)).data
      ?.inbox?.[0];
    if (m) {
      const f = (
        await gql(
          `{ message(mailbox: "${name}", id: "${m.id}") { html data } }`,
        )
      ).data?.message;
      const text = `${m.subject} ${String(f?.html || f?.data).replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ")}`;
      const code = /(?<![\w#=])\d{6}(?!\w)/.exec(text)?.[0];
      if (code) return code;
      mailLog += ", a mail without a code";
    }
    await Bun.sleep(2000);
  }
  return "";
};
Bun.serve({
  port: 5174,
  hostname: "localhost",
  idleTimeout: 120,
  async fetch(r) {
    const u = new URL(r.url);
    const answer = async () => {
      if (u.pathname === "/new") return newGame();
      if (u.pathname === "/resign")
        return (friend.send({ type: "resign" }), "ok");
      if (u.pathname === "/mail") return mailCode(u.searchParams.get("name")!);
      if (u.pathname === "/plain") return "plain page";
      if (u.pathname === "/mail-log") return mailLog;
      if (u.pathname === "/asked") return asked.join(" | ");
      if (u.pathname === "/quit")
        return (setTimeout(() => (server.kill(), process.exit(0)), 100), "bye");
      return "?";
    };
    try {
      return new Response(await answer());
    } catch (e) {
      appendFileSync("probe/helper-errors.log", `${u.pathname} ${String(e)}\n`);
      return new Response(`ERROR ${String(e).slice(0, 200)}`, { status: 500 });
    }
  },
});
console.log("ready");
