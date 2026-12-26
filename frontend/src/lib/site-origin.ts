/**
 * The address of our server, for the API, the sockets, log-in, log-out and the
 * links that a player shares. Take it from here and not from
 * `window.location.origin`: the phone app's pages come from the phone itself
 * (`capacitor://localhost`), so their own address is no server.
 *
 * mobile/build-app.ts writes the tag into the app's page. The site's page has
 * none, and there the page's own address is the server's.
 */
const SERVER_TAG = 'meta[name="wall-game-server"]';

export const siteOrigin = (): string => {
  const inApp =
    typeof document === "undefined"
      ? undefined
      : document.querySelector<HTMLMetaElement>(SERVER_TAG)?.content;
  if (inApp) return inApp;
  // Tests load this code without a page: their addresses stay relative.
  return typeof window === "undefined" ? "" : window.location.origin;
};

/** The app's web build, from the same tool; undefined on the site. */
const BUILD_TAG = 'meta[name="wall-game-build"]';

export const appBuild = (): string | undefined =>
  typeof document === "undefined"
    ? undefined
    : document.querySelector<HTMLMetaElement>(BUILD_TAG)?.content;

/** The address of a socket, with its parameters if it has any. */
export const siteSocketUrl = (
  path: string,
  parameters: Record<string, string> = {},
): string => {
  const url = new URL(siteOrigin());
  // Not new URL(path, ...): that reads a "?" or "#" in a game id as the start
  // of the parameters or of the #part.
  url.pathname = path;
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams(parameters).toString();
  return url.toString();
};
