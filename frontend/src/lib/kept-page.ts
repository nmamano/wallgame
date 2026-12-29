import type { QueryClient } from "@tanstack/react-query";
import { getCurrentUser, userQueryOptions } from "@/lib/api";

/**
 * For a page that the browser kept whole in memory and shows again after
 * "back". It never asks again who the player is, so a player who has signed out
 * in the meantime still looks signed in. Everything on it can belong to the old
 * player, so it loads new instead of changing piece by piece.
 */
export async function reloadIfPlayerChanged(
  queryClient: QueryClient,
  reload: () => void,
): Promise<void> {
  const shown = queryClient.getQueryData(userQueryOptions.queryKey);
  if (!shown) return; // it does not know the player yet, and still asks
  // Without an answer nothing is known, so the page stays as it is.
  const now = await getCurrentUser().catch(() => null);
  if (now && now.user?.id !== shown.user?.id) reload();
}
