import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { APP_BUILD_HEADER } from "../shared/contracts/app-build";

/**
 * Where the phone app's pages come from: the iPhone's web view and Android's.
 *
 * THE ORIGIN IS NO PROOF OF OUR APP. Every Capacitor app has the same two, a
 * page on https://localhost has the second one, and a script can send either.
 * So it gives only what a guest has: never trust it for more.
 */
export const APP_ORIGINS = ["capacitor://localhost", "https://localhost"];

export const isAppOrigin = (origin: string | undefined): boolean =>
  origin !== undefined && APP_ORIGINS.includes(origin);

const allowApp = cors({
  origin: APP_ORIGINS,
  allowMethods: ["GET", "POST", "PUT"],
  allowHeaders: ["Authorization", "Content-Type", APP_BUILD_HEADER],
  maxAge: 600,
});

/**
 * Lets the app's pages read the API. No Allow-Credentials: cookies stay out.
 *
 * Only for the app's origins. For any other one, cors() would answer a
 * preflight that is a 404 today. The answers to others carry no "Vary: Origin",
 * so no /api answer may be cached publicly (none is, 2026-12-26).
 */
export const appCors: MiddlewareHandler = (c, next) =>
  isAppOrigin(c.req.header("origin")) ? allowApp(c, next) : next();
