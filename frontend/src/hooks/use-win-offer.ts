import { useEffect, useState } from "react";
import {
  decideWinOffer,
  NUDGE_SHOWN_EVENT,
  NUDGE_SIGNUP_CLICK_EVENT,
  rememberWinOfferTap,
  type WinOfferTrigger,
} from "@/lib/account-nudge";
import { browserSendEvent } from "@/lib/analytics";
import { startAuth, whenStillHere } from "@/lib/auth-links";
import { browserStorage } from "@/lib/browser-storage";
import { isEmbedded } from "@/lib/embedded-mode";
import { isPhoneApp } from "@/lib/on-phone";

/** The offer the end panel shows, and what its button does. */
export interface WinOffer {
  trigger: WinOfferTrigger;
  handleSignUp: () => void;
  /**
   * The browser is on its way to the sign-up form, which takes some seconds on
   * a phone. A second tap would start the trip again.
   */
  isLeaving: boolean;
}

/**
 * The account offer after a guest's win or solved video puzzle (task B).
 * The rules are `decideWinOffer` in lib/account-nudge.ts; this claims the
 * session's one offer, counts it, and keeps it on screen for this game until
 * the player leaves it. A new game (a rematch, Try again) hides it.
 */
export function useWinOffer({
  gameId,
  trigger,
  authSettled,
  isLoggedIn,
}: {
  gameId: string;
  trigger: WinOfferTrigger | null;
  authSettled: boolean;
  isLoggedIn: boolean;
}): WinOffer | null {
  const [shown, setShown] = useState<{
    gameId: string;
    trigger: WinOfferTrigger;
  } | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    if (shown?.gameId === gameId) return;
    const decision = decideWinOffer({
      gameId,
      trigger,
      embedded: isEmbedded(),
      authSettled,
      isLoggedIn,
      session: browserStorage("session"),
    });
    if (!decision.show) return;
    // One event per offer actually made: the click rate's denominator.
    browserSendEvent(NUDGE_SHOWN_EVENT, { trigger: decision.trigger });
    setShown({ gameId, trigger: decision.trigger });
  }, [gameId, trigger, authSettled, isLoggedIn, shown]);

  if (shown?.gameId !== gameId || isLoggedIn) return null;
  const offerTrigger = shown.trigger;
  return {
    trigger: offerTrigger,
    isLeaving,
    handleSignUp: () => {
      // The phone app's page stays, under the sign-in window.
      if (!isPhoneApp()) {
        setIsLeaving(true);
        whenStillHere(() => setIsLeaving(false));
      }
      rememberWinOfferTap(gameId, browserStorage("session"));
      // Before the navigation: the assignment below can tear the page
      // down before a queued request leaves.
      browserSendEvent(NUDGE_SIGNUP_CLICK_EVENT, { trigger: offerTrigger });
      // Back to this game after the sign-up, where its guest games are
      // linked to the new account (B1).
      startAuth("register");
    },
  };
}
