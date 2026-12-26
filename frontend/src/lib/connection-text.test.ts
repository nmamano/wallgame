import { expect, test } from "bun:test";
import { connectionText } from "./connection-text";

const say = (now: Partial<Parameters<typeof connectionText>[0]>) =>
  connectionText({
    transport: "open",
    kept: null,
    isSlow: false,
    clockRuns: true,
    dropped: null,
    ...now,
  });

test("a move that was never sent, and one that the server may have", () => {
  const away = { transport: "reconnecting" } as const;
  expect(say({ ...away, kept: "unsent" })).toBe(
    "No connection. Your move is not sent yet, and your clock runs.",
  );
  expect(say({ ...away, kept: "unsent", clockRuns: false })).toBe(
    "No connection. Your move is not sent yet.",
  );
  expect(say({ ...away, kept: "unanswered" })).toBe(
    "No connection. We do not know yet if your move arrived.",
  );
  expect(say(away)).toBe("Reconnecting to the server...");
});

test("a normal move needs no word, a slow one does", () => {
  expect(say({ kept: "sending" })).toBeNull();
  expect(say({ kept: "sending", isSlow: true })).toBe("Sending your move...");
});

test("a dropped move, with the server's reason if it gave one", () => {
  expect(say({ dropped: { reason: null } })).toBe(
    "Your move was not played: the game changed in the meantime.",
  );
  expect(say({ dropped: { reason: "Illegal wall" } })).toBe(
    "Your move was not played: Illegal wall",
  );
  expect(say({ transport: "gone", dropped: { reason: null } })).toBe(
    "This game is no longer available.",
  );
});
