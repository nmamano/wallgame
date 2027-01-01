/** The colour of the phone's clock follows the page's theme. */
import { expect, test } from "bun:test";
import { followTheme, isUnderClock } from "../mobile/web/system-bars";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const android = (webView: string) =>
  `Mozilla/5.0 (Linux; Android 16; Pixel 7 Build/BP22; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${webView} Mobile Safari/537.36`;

test("the page is under the clock on an iPhone and in a new web view", () => {
  expect(isUnderClock(IPHONE)).toBe(true);
  expect(isUnderClock(android("149.0.7827.5"))).toBe(true);
  expect(isUnderClock(android("140.0.0.0"))).toBe(true);
  expect(isUnderClock(android("139.0.7258.1"))).toBe(false);
  expect(isUnderClock(android("99.0.0.0"))).toBe(false);
});

/** What the phone hears while the theme goes from dark to light and back. */
const heard = (userAgent: string) => {
  const styles: string[] = [];
  let theme = "dark";
  let change = () => {
    throw new Error("nobody listens to the theme");
  };
  const { document, MutationObserver, navigator } = globalThis;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent },
  });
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
  Object.assign(globalThis, { document, MutationObserver });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: navigator,
  });
  return styles;
};

test("the phone hears the theme at the start and at each change, once", () => {
  expect(heard(IPHONE)).toEqual(["DARK", "LIGHT", "DARK"]);
});

test("the clock stays light where our dark window is behind it", () => {
  expect(heard(android("133.0.6943.137"))).toEqual(["DARK"]);
});
