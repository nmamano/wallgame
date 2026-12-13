import { describe, expect, it } from "bun:test";
import type { AttachMessage } from "../../shared/contracts/custom-bot-protocol";
import { attachForLog } from "./ws-client";

describe("attachForLog", () => {
  it("masks the official token of every bot and keeps the rest", () => {
    const message = {
      type: "attach",
      protocolVersion: 3,
      clientId: "c1",
      bots: [
        { botId: "a", name: "A", username: null, officialToken: "secret-1" },
        { botId: "b", name: "B", username: null },
      ],
      client: { name: "test", version: "1" },
    } as unknown as AttachMessage;
    const line = attachForLog(message);
    expect(line).not.toContain("secret-1");
    const parsed = JSON.parse(line) as {
      clientId: string;
      bots: Record<string, unknown>[];
    };
    expect(parsed.clientId).toBe("c1");
    expect(parsed.bots[0].officialToken).toBe("<redacted>");
    expect(parsed.bots[0].botId).toBe("a");
    expect("officialToken" in parsed.bots[1]).toBe(false);
  });
});
