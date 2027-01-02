/**
 * The name that this device shows for a seat. Every page that shows a name of
 * another player takes it from here.
 */
import { useCallback } from "react";
import { useLocalStorageState } from "@/hooks/use-local-storage";
import { appBuild } from "@/lib/site-origin";
import { BLOCKED_NAME, REMOVED_NAME } from "../../../shared/domain/player-name";

export interface NamedSeat {
  displayName: string;
  isBot: boolean;
}

/**
 * Anybody can connect a bot, and no filter reads its name. The stores want a
 * report and a filter for what strangers write, so the app shows only the names
 * of our own bots, with the ones they had in past games.
 */
const OUR_BOTS = new Set([
  "Easy Bot",
  "Normal Bot",
  "Medium Bot",
  "Hard Bot",
  "Superhuman Bot",
  "Ruthless Bot",
  "PuzzleBot",
  "Deep Wallwars",
  "Deep Wallwars Classic",
  "Deep Wallwars Standard",
  "Deep Wallwars Universal",
]);

export const shownName = (
  { displayName, isBot }: NamedSeat,
  blocked: readonly string[],
  isApp: boolean,
): string => {
  if (isBot)
    return isApp && !OUR_BOTS.has(displayName) ? "Custom bot" : displayName;
  return blocked.includes(displayName.toLowerCase())
    ? BLOCKED_NAME
    : displayName;
};

/** A player wrote this name. We made the names of guests and of empty seats. */
export const isPlayersName = ({ displayName, isBot }: NamedSeat): boolean =>
  !isBot &&
  displayName !== REMOVED_NAME &&
  !/^(guest|deleted)\b/i.test(displayName);

/** In lowercase letters. Only on this device: the server does not know it. */
export const useBlockedNames = () =>
  useLocalStorageState<string[]>("wall-game-blocked-names", []);

export const useShownName = (): ((seat: NamedSeat) => string) => {
  const [blocked] = useBlockedNames();
  return useCallback(
    (seat) => shownName(seat, blocked, appBuild() !== undefined),
    [blocked],
  );
};
