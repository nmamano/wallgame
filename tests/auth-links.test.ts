/**
 * After "Save my win", the button is busy until the browser shows the sign-up
 * form. It must be free again for a player who is still on our page or came back.
 */

import { describe, expect, it } from "bun:test";
import { whenStillHere } from "../frontend/src/lib/auth-links";

const LIMIT_MS = 20;

describe("whenStillHere", () => {
  it("calls at once when the player comes back, and only once", async () => {
    const page = new EventTarget();
    let calls = 0;
    whenStillHere(() => calls++, page, LIMIT_MS);
    expect(calls).toBe(0);
    page.dispatchEvent(new Event("pageshow"));
    expect(calls).toBe(1);
    page.dispatchEvent(new Event("pageshow"));
    await Bun.sleep(3 * LIMIT_MS);
    expect(calls).toBe(1);
  });

  it("calls after the limit when the browser never left", async () => {
    const page = new EventTarget();
    let calls = 0;
    whenStillHere(() => calls++, page, LIMIT_MS);
    await Bun.sleep(3 * LIMIT_MS);
    expect(calls).toBe(1);
    page.dispatchEvent(new Event("pageshow"));
    expect(calls).toBe(1);
  });
});
