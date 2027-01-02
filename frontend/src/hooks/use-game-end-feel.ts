import { useEffect, useRef } from "react";
import { onPhone } from "@/lib/on-phone";

/**
 * In the phone app, the end of a game can be felt. Only of a game that ran on this
 * page: not when a finished one is opened.
 *
 * `hasWon` is null until the game has a result.
 */
export const useGameEndFeel = (isPlaying: boolean, hasWon: boolean | null) => {
  const hasPlayed = useRef(false);
  useEffect(() => {
    if (isPlaying) hasPlayed.current = true;
    else if (hasWon !== null && hasPlayed.current) {
      hasPlayed.current = false;
      void onPhone((phone) => phone.feelGameEnd(hasWon));
    }
  }, [isPlaying, hasWon]);
};
