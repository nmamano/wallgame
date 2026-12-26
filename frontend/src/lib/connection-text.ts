import type { KeptMoveReport, TransportState } from "@/lib/game-client";

/**
 * What the player reads about the connection and about a move that the server's
 * board does not show yet, or null. It says only what is known at that moment.
 */
export const connectionText = ({
  transport,
  kept,
  isSlow,
  clockRuns,
  dropped,
}: {
  transport: TransportState;
  kept: KeptMoveReport["status"] | null;
  /** The answer takes longer than usual. */
  isSlow: boolean;
  /** The player's own clock, as far as this page knows. */
  clockRuns: boolean;
  /** A move that was not played, with the server's reason if it gave one. */
  dropped: { reason: string | null } | null;
}): string | null => {
  if (transport === "gone") return "This game is no longer available.";
  if (transport === "moved")
    return "This game was opened in another tab or device.";
  if (kept === "unsent")
    return `No connection. Your move is not sent yet${clockRuns ? ", and your clock runs" : ""}.`;
  if (kept === "unanswered")
    return "No connection. We do not know yet if your move arrived.";
  if (transport !== "open") return "Reconnecting to the server...";
  if (kept === "sending" && isSlow) return "Sending your move...";
  if (dropped)
    return `Your move was not played: ${dropped.reason ?? "the game changed in the meantime."}`;
  return null;
};
