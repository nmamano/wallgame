import { appBuild } from "./site-origin";

/** True in the phone app, false on the site. */
export const isPhoneApp = () => appBuild() !== undefined;

/**
 * Does something that only the phone app can do (phone.ts). The site does nothing
 * here and never loads that code. A fault of the phone never stops the page.
 */
export const onPhone = <T>(
  use: (phone: typeof import("./phone")) => T | Promise<T>,
): Promise<T | undefined> =>
  isPhoneApp()
    ? import("./phone").then(use).catch((error: unknown) => {
        console.warn(error);
        return undefined;
      })
    : Promise.resolve(undefined);
