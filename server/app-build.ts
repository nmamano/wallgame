/**
 * The phone app's web build: the app loads it from here, and plays online only
 * with exactly this one (info/mobile-apps.md, part 2). The build comes from the
 * same commit as the server, so a deploy and a rollback both reach the app.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono, MiddlewareHandler } from "hono";
import { createBunWebSocket } from "hono/bun";
import {
  APP_BUILD_HEADER,
  APP_BUILD_PARAM,
  UPDATE_NEEDED,
  UPDATE_NEEDED_CLOSE_CODE,
  type AppBuild,
} from "../shared/contracts/app-build";
import { isAppOrigin } from "./app-origins";
import { logLine } from "./log-line";

const { upgradeWebSocket } = createBunWebSocket();

/** "missing": the files should be there. The site goes on, the app does not. */
export type AppBundle = { folder: string; build: AppBuild } | "missing";

/** Undefined on a developer's computer, where nothing is checked then. */
export const loadAppBundle = (
  folder = join(import.meta.dirname, "../mobile/dist"),
): AppBundle | undefined => {
  if (process.env.NODE_ENV !== "production") return undefined;
  try {
    const list = readFileSync(join(folder, "build.json"), "utf8");
    return { folder, build: JSON.parse(list) as AppBuild };
  } catch (error) {
    console.error("[app-build] no app files, so no online play there", error);
    return "missing";
  }
};

/** Open to each app for ever: see who is signed in, log out, and delete. */
const isOpen = (path: string): boolean =>
  path === "/api/me" ||
  path === "/api/account/delete" ||
  path.startsWith("/api/app/");

/**
 * Refuses the app's requests from another build. It must stand ahead of
 * everything that reads the login: a refused socket must not use up its ticket.
 *
 * No protection against a person who writes requests by hand, and need not be.
 */
export const requireAppBuild = (bundle: AppBundle): MiddlewareHandler => {
  const id = bundle === "missing" ? undefined : bundle.build.id;
  const isRight = (build: string | undefined) =>
    id !== undefined && build === id;
  const closeAtOnce = upgradeWebSocket(() => ({
    onOpen: (_event, ws) =>
      ws.close(UPDATE_NEEDED_CLOSE_CODE, "The app needs the new version"),
  }));
  return async (c, next) => {
    if (!isAppOrigin(c.req.header("origin"))) return next();
    if (c.req.path.startsWith("/ws/")) {
      if (isRight(c.req.query(APP_BUILD_PARAM))) return next();
      const upgraded = await closeAtOnce(c, () => Promise.resolve());
      return upgraded ?? c.text("The app needs the new version", 409);
    }
    if (isOpen(c.req.path) || isRight(c.req.header(APP_BUILD_HEADER)))
      return next();
    return c.json(
      {
        code: UPDATE_NEEDED,
        error: "This needs the new version of the app.",
      },
      409,
    );
  };
};

/** Anybody can send these, so only what has their form goes into the log. */
const ofForm = (value: string | undefined, form: RegExp) =>
  value && form.test(value) ? value : undefined;
const BUILD_ID = /^[0-9a-f]{16}$/;

export const registerAppBuildRoutes = (
  app: Hono,
  bundle: AppBundle | undefined,
) => {
  app.use("/app/*", async (c, next) => {
    await next();
    // Else a search engine finds a second home page here.
    c.header("X-Robots-Tag", "noindex");
  });

  if (bundle !== undefined && bundle !== "missing") {
    const { folder, build } = bundle;
    const files = new Set(
      build.files.map(({ hash, name }) => `${hash}/${name}`),
    );

    app.get("/app/build.json", (c) => {
      logLine("[app-look]", {
        system: ofForm(c.req.query("system"), /^(ios|android)$/),
        app: ofForm(c.req.query("app"), /^\d{1,4}(\.\d{1,4}){0,3}$/),
        from: ofForm(c.req.query("from"), BUILD_ID),
        failed: ofForm(c.req.query("failed"), BUILD_ID),
      });
      return c.json(build, 200, { "Cache-Control": "no-store" });
    });

    app.get("/app/files/:hash/:name{.+}", (c, next) => {
      const { hash, name } = c.req.param();
      if (!files.has(`${hash}/${name}`)) return next();
      return new Response(Bun.file(join(folder, name)), {
        headers: {
          // "no-transform": one changed byte in a file stops every phone.
          "Cache-Control": "public, max-age=31536000, immutable, no-transform",
          "Content-Type": "application/octet-stream",
        },
      });
    });
  }

  app.all("/app/*", (c) =>
    c.text("Not found", 404, { "Cache-Control": "no-store" }),
  );
};
