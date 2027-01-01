/** The colour of the phone's clock follows the page's theme. */
import { expect, test } from "bun:test";
import { followTheme } from "../mobile/web/system-bars";

test("the phone hears the theme at the start and at each change, once", () => {
  const styles: string[] = [];
  let theme = "dark";
  let change = () => {
    throw new Error("nobody listens to the theme");
  };
  const { document, MutationObserver } = globalThis;
  Object.assign(globalThis, {
    document: {
      documentElement: {
        classList: { contains: (name: string) => name === theme },
      },
    },
    MutationObserver: class {
      constructor(tell: () => never) {
        change = tell;
      }
      observe() {
        return undefined;
      }
    },
    Capacitor: {
      nativePromise: (
        ...[, , options]: [string, string, { style: string }]
      ) => {
        styles.push(options.style);
        // The phone may refuse. That is no fault of the page.
        return Promise.reject(new Error("no"));
      },
    },
  });
  const turn = (to: string) => {
    theme = to;
    change();
  };
  followTheme();
  turn("light");
  turn("light");
  turn("dark");
  expect(styles).toEqual(["DARK", "LIGHT", "DARK"]);
  Object.assign(globalThis, { document, MutationObserver });
});
