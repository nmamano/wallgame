import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidatePuzzleProgress } from "@/hooks/use-puzzle-progress";
import { api, userQueryOptions } from "@/lib/api";
import { browserSendEvent } from "@/lib/analytics";
import { getAnonymousId } from "@/lib/anonymous-id";
import { SIGN_UP_EVENT } from "@/lib/auth-links";
import { endGuestGamesMark, hasGuestGamesMark } from "@/lib/guest-games-mark";

/** One request per page load is enough; the answer ends the mark. */
let linkRequested = false;

/**
 * After a sign-in, sends this browser's anonymous id once, so a NEW account
 * takes its guest games (task B). The rule (is the account new?) and the
 * write are on the server (POST /api/me/guest-games); this only supplies the
 * id, which lives in localStorage and so cannot reach the callback.
 *
 * The answer also says if the account is new, which is when a sign-up counts.
 */
export function useLinkGuestGamesAfterSignup(): void {
  const queryClient = useQueryClient();
  const { data } = useQuery(userQueryOptions);
  const signedIn = Boolean(data?.user);

  useEffect(() => {
    if (!signedIn || linkRequested || !hasGuestGamesMark()) return;
    const anonymousId = getAnonymousId();
    if (!anonymousId) return;
    linkRequested = true;
    // Best effort: a failed link leaves the guest games as they were, which
    // is what happened before this existed.
    void api.me["guest-games"]
      .$post({ json: { anonymousId } })
      .then(async (response) => {
        // Not after a fault of the server, or when it takes no more requests now.
        if (response.status < 500 && response.status !== 429)
          endGuestGamesMark();
        if (!response.ok) return;
        // The puzzle list can have asked for the account's wins before this.
        const { linked, newAccount } = await response.json();
        if (newAccount) browserSendEvent(SIGN_UP_EVENT);
        if (linked > 0) invalidatePuzzleProgress(queryClient);
      })
      .catch(() => undefined);
  }, [signedIn, queryClient]);
}
