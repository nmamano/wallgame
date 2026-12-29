import {
  APP_BUILD_PARAM,
  UPDATE_NEEDED_CLOSE_CODE,
} from "../../../shared/contracts/app-build";
import { reportRefusal } from "@/lib/app-update";
import { appBuild, siteSocketUrl } from "@/lib/site-origin";

/**
 * The one place that opens a socket to our server. In the phone app it names
 * the app's build, and hears when the server refuses that build. The caller must
 * not try again after UPDATE_NEEDED_CLOSE_CODE.
 */
export const openSiteSocket = (
  path: string,
  parameters: Record<string, string> = {},
): WebSocket => {
  const build = appBuild();
  const socket = new WebSocket(
    siteSocketUrl(
      path,
      build ? { ...parameters, [APP_BUILD_PARAM]: build } : parameters,
    ),
  );
  socket.addEventListener("close", ({ code }) => {
    if (code === UPDATE_NEEDED_CLOSE_CODE) reportRefusal(false);
  });
  return socket;
};
