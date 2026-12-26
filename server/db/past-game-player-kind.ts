import type { PastGamePlayerKind } from "../../shared/contracts/games";
import { DELETED_PLAYER_NAME } from "../deleted-logins";

export const classifyPastGamePlayer = (
  playerConfigType: string,
  userId: number | null,
  displayName: string,
): PastGamePlayerKind => {
  if (playerConfigType === "bot" || playerConfigType === "custom bot") {
    return "bot";
  }
  if (userId !== null) return "member";
  // Only a deletion writes this name: no player can choose it, and the server
  // names the guests.
  return displayName === DELETED_PLAYER_NAME ? "deleted" : "guest";
};
