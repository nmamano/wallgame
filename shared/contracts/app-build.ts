/**
 * What the phone app and our server say to each other about the app's web build
 * (info/mobile-apps.md, part 2).
 *
 * THE VALUES HERE AND THE FORM OF THE ADDRESSES NEVER CHANGE. An app from the
 * store speaks them for as long as somebody has it, and with other ones it could
 * never load the build that knows the new ones:
 *
 *   GET /app/build.json?from=<build>&system=<AppSystem>&app=<1.0>&failed=<build>
 *       answers an AppBuild. `failed` is a build that did not start.
 *   GET /app/files/<hash>/<name>
 *       answers one file of that build.
 *
 * No Zod: mobile/web/app-start.ts reads this too, and must stay small.
 */

/** Each /api request of the app names its build here. */
export const APP_BUILD_HEADER = "X-App-Build";
/** The same for a socket, in its address: a page cannot give it a header. */
export const APP_BUILD_PARAM = "build";
/** With status 409: the app has another build than the server. */
export const UPDATE_NEEDED = "update-needed";
/** The same for a socket: a page can read a close code, but no HTTP status. */
export const UPDATE_NEEDED_CLOSE_CODE = 4426;

export type AppSystem = "ios" | "android";

export interface AppBuild {
  id: string;
  files: { name: string; hash: string }[];
  /** The oldest app version that can run this build, and where to get one. */
  apps: Record<AppSystem, { oldest: string; store: string }>;
}

/**
 * The site's code sends this event on `window`, and mobile/web/app-start.ts
 * hears it. Both are in the same build, so this one can change.
 */
export const UPDATE_NEEDED_EVENT = "wall-game-update-needed";
export interface UpdateNeededDetail {
  /** The person wanted something from the server, so they must see a message. */
  wanted: boolean;
}
