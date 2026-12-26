import { describe, expect, it } from "bun:test";
import { classifyPastGamePlayer } from "../../server/db/past-game-player-kind";

describe("classifyPastGamePlayer", () => {
  it("classifies current and historical bot storage before account identity", () => {
    expect(classifyPastGamePlayer("bot", 42, "Name")).toBe("bot");
    expect(classifyPastGamePlayer("custom bot", 42, "Name")).toBe("bot");
  });

  it("distinguishes members from guests", () => {
    expect(classifyPastGamePlayer("matched user", 42, "Name")).toBe("member");
    expect(classifyPastGamePlayer("friend", null, "Name")).toBe("guest");
  });

  it("tells a deleted account from a guest", () => {
    const kind = classifyPastGamePlayer("friend", null, "Deleted player");
    expect(kind).toBe("deleted");
  });
});
