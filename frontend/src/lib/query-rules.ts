/**
 * How the site's requests behave without a network. In the phone app a player can
 * be in a plane, and each page must show what it has at once.
 *
 * The library's own rule stops a request while the phone says "offline", and the
 * page waits for it: a tap on "Puzzles" did nothing for 40 s (2026-12-26). So a
 * request starts always. Without a network it fails at once and is not tried
 * again; when the network is back, the library asks again by itself.
 *
 * With a network nothing differs from the library's own rule, also not when a
 * request fails: the same tries at the same times (query-rules.test.ts).
 */
import { onlineManager, type DefaultOptions } from "@tanstack/react-query";
import { UpdateNeededError } from "./app-update";
import { isPhoneApp } from "./on-phone";

export const QUERY_RULES: NonNullable<DefaultOptions["queries"]> = {
  networkMode: "always",
  // "always" turns this off, unless it is said.
  refetchOnReconnect: true,
  // The library's own rule, but for no network, and for the phone app's old
  // build: the server refuses that one each time.
  retry: (failures, error) =>
    failures < 3 &&
    onlineManager.isOnline() &&
    !(error instanceof UpdateNeededError),
};

/**
 * The library believes "online" until the phone reports a change. An app that
 * starts in a plane would wait as for a slow server, and would not ask again
 * after the landing. Call it before the first request.
 *
 * Only in the app: a browser on a computer can say "offline" with a good network,
 * and then the site would hold each vote and each setting for ever.
 */
export const readNetworkAtStart = ({
  isApp = isPhoneApp(),
  isOnline = navigator.onLine,
} = {}) => {
  if (isApp) onlineManager.setOnline(isOnline);
};
