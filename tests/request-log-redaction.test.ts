/**
 * The request log never holds a credential from the query (task 3cd7627d).
 *
 * Hono's logger() prints `<-- METHOD /path?query` and `--> METHOD /path?query
 * STATUS TIME`. The seat token (GET /api/games/:id?token=), the socket token
 * (/ws/games/:id?token=) and the OAuth callback's code and state all travel in
 * the query, so the production log held them until this fix (245 lines in 22
 * hours, measured 2026-12-16).
 */
import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { redactRequestLine } from "../server/log-line";

describe("redactRequestLine", () => {
  it("redacts the seat token on the game route, both log lines", () => {
    expect(
      redactRequestLine("<-- GET /api/games/Z7LqQ38t?token=a1B2-c3_D4"),
    ).toBe("<-- GET /api/games/Z7LqQ38t?token=<redacted>");
    expect(
      redactRequestLine("--> GET /api/games/Z7LqQ38t?token=a1B2-c3_D4 200 4ms"),
    ).toBe("--> GET /api/games/Z7LqQ38t?token=<redacted> 200 4ms");
  });

  it("redacts the socket token on the game socket", () => {
    expect(redactRequestLine("<-- GET /ws/games/Z7LqQ38t?token=s0ck3t")).toBe(
      "<-- GET /ws/games/Z7LqQ38t?token=<redacted>",
    );
  });

  it("redacts the phone app's ticket beside it", () => {
    expect(
      redactRequestLine(
        "<-- GET /ws/games/Z7LqQ38t?token=s0ck3t&ticket=t1ck3t",
      ),
    ).toBe("<-- GET /ws/games/Z7LqQ38t?token=<redacted>&ticket=<redacted>");
  });

  it("redacts code and state on the OAuth callback and keeps other params", () => {
    expect(
      redactRequestLine(
        "<-- GET /api/callback?code=abc%2Fdef&scope=openid&state=xyz",
      ),
    ).toBe(
      "<-- GET /api/callback?code=<redacted>&scope=openid&state=<redacted>",
    );
  });

  it("redacts a credential param that is not the first one", () => {
    expect(
      redactRequestLine("<-- GET /api/games/x?view=1&token=t0k#frag"),
    ).toBe("<-- GET /api/games/x?view=1&token=<redacted>#frag");
  });

  it("leaves params whose name only contains a credential name", () => {
    const line = "<-- GET /go/4?fbclid=IwAR0&tokenizer=on&my_token=k&xcode=9";
    expect(redactRequestLine(line)).toBe(line);
  });

  it("redacts a percent-encoded key, which Hono decodes to a credential name", () => {
    expect(redactRequestLine("<-- GET /api/games/a?%74oken=SECRET")).toBe(
      "<-- GET /api/games/a?%74oken=<redacted>",
    );
    expect(redactRequestLine("<-- GET /ws/games/a?x=1&to%6Ben=S2")).toBe(
      "<-- GET /ws/games/a?x=1&to%6Ben=<redacted>",
    );
    expect(redactRequestLine("<-- GET /api/callback?%63ode=C&st%61te=S")).toBe(
      "<-- GET /api/callback?%63ode=<redacted>&st%61te=<redacted>",
    );
  });

  it("keeps an encoded key that only contains a credential name, or does not decode", () => {
    const line = "<-- GET /a?%74okenizer=X&%E0token=Y&%74oken%ZZ=Z";
    expect(redactRequestLine(line)).toBe(line);
  });

  it("leaves a line with no query", () => {
    const line = "--> GET /api/games/past 200 12ms";
    expect(redactRequestLine(line)).toBe(line);
  });
});

describe("createApp request logger", () => {
  let createApp: typeof import("../server/app").createApp;

  beforeAll(async () => {
    process.env.DATABASE_URL = "postgres://inert:inert@127.0.0.1:5432/inert";
    ({ createApp } = await import("../server/app"));
  });

  it("prints both request lines without the token value", async () => {
    const log = spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const res = await createApp().app.request(
        "http://localhost/api/no-such-route?token=SEATSECRET123&x=1",
      );
      expect(res.status).toBe(404);
      const lines = log.mock.calls.map((call) => call.join(" "));
      const requestLines = lines.filter((line) => /^(<--|-->) /.test(line));
      expect(requestLines).toHaveLength(2);
      for (const line of requestLines) {
        expect(line).toContain("/api/no-such-route?token=<redacted>&x=1");
      }
      expect(lines.join("\n")).not.toContain("SEATSECRET123");
    } finally {
      log.mockRestore();
    }
  });
});
