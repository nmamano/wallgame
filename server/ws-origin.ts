/**
 * ADDITIONAL_WS_ORIGINS is a comma-separated list of exact HTTP(S) origins.
 * Validate it at startup; paths, credentials and wildcards are not origins.
 */
export function createWsOriginCheck(
  nodeEnv: string | undefined,
  additionalOrigins?: string,
): (origin: string | undefined) => boolean {
  const allowedOrigins =
    nodeEnv !== "production"
      ? ["http://localhost:5173"]
      : ["https://wallgame.io"];
  if (additionalOrigins) {
    for (const entry of additionalOrigins.split(",")) {
      const origin = entry.trim();
      let url: URL;
      try {
        url = new URL(origin);
      } catch {
        throw new Error(
          "ADDITIONAL_WS_ORIGINS must contain exact HTTP(S) origins",
        );
      }
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.origin !== origin ||
        origin.includes("*")
      ) {
        throw new Error(
          "ADDITIONAL_WS_ORIGINS must contain exact HTTP(S) origins",
        );
      }
      allowedOrigins.push(origin);
    }
  }
  return (origin) => !origin || allowedOrigins.includes(origin);
}

/**
 * For a POST that a foreign site must not be able to send with the player's
 * cookies. The site's own pages are exactly the origins that its game socket
 * accepts, so ADDITIONAL_WS_ORIGINS also says which ones can log out.
 *
 * This relies on the browser sending the site's real Origin on a same-origin
 * POST. It does under the default Referrer-Policy; under "Referrer-Policy:
 * no-referrer" (set by the app, Caddy or Cloudflare) the browser sends "Origin:
 * null" instead, and every such request would get a 403.
 */
export const isSiteOrigin = createWsOriginCheck(
  process.env.NODE_ENV,
  process.env.ADDITIONAL_WS_ORIGINS,
);
