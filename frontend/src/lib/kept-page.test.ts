import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { userQueryOptions } from "@/lib/api";
import { reloadIfPlayerChanged } from "./kept-page";

const fetchSpy = spyOn(globalThis, "fetch");
afterEach(() => fetchSpy.mockReset());

interface Me {
  user: { id: string } | null;
}
const ANA: Me = { user: { id: "kp_ana" } };
const BEN: Me = { user: { id: "kp_ben" } };
const GUEST: Me = { user: null };

/** Whether the page loads new, when it shows one player and the server says another. */
const reloads = async (shown: Me | undefined, answer: () => Response) => {
  const queryClient = new QueryClient();
  if (shown) queryClient.setQueryData(userQueryOptions.queryKey, shown);
  fetchSpy.mockImplementation((() =>
    Promise.resolve(answer())) as unknown as typeof fetch);
  let reloaded = 0;
  await reloadIfPlayerChanged(queryClient, () => reloaded++);
  return reloaded;
};

describe("a page that the browser kept in memory", () => {
  test("loads new when the player has changed", async () => {
    expect(await reloads(ANA, () => Response.json(GUEST))).toBe(1);
    expect(await reloads(ANA, () => Response.json(BEN))).toBe(1);
    expect(await reloads(GUEST, () => Response.json(ANA))).toBe(1);
  });

  test("stays when the player is the same", async () => {
    expect(await reloads(ANA, () => Response.json(ANA))).toBe(0);
    expect(await reloads(GUEST, () => Response.json(GUEST))).toBe(0);
  });

  test("stays when nobody can say who the player is", async () => {
    expect(await reloads(ANA, () => new Response("", { status: 500 }))).toBe(0);
    expect(await reloads(ANA, () => Response.error())).toBe(0);
    expect(await reloads(undefined, () => Response.json(ANA))).toBe(0);
  });
});
