/** The colour of the phone's clock, and of what is behind it, follows the page's theme. */
import { expect, test } from "bun:test";
import { followTheme } from "../mobile/web/system-bars";

const settle = () => new Promise((done) => setTimeout(done, 0));

/** What the phone hears while the theme goes from dark to light and back. */
const heard = async (system: "ios" | "android", refused?: string) => {
  const calls: string[] = [];
  let theme = "dark";
  let change = () => {
    throw new Error("nobody listens to the theme");
  };
  const { document, MutationObserver, console } = globalThis;
  Object.assign(globalThis, {
    console: { ...console, warn: () => undefined },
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
      getPlatform: () => system,
      nativePromise: (
        plugin: string,
        method: string,
        { style }: { style: string },
      ) => {
        calls.push(`${plugin}.${method} ${style}`);
        return plugin === refused
          ? Promise.reject(new Error("no"))
          : Promise.resolve();
      },
    },
  });
  followTheme();
  await settle();
  for (const to of ["light", "light", "dark"]) {
    theme = to;
    change();
    await settle();
  }
  Object.assign(globalThis, { document, MutationObserver, console });
  return calls;
};

test("an iPhone hears the clock's colour at the start and at each change, once", async () => {
  const calls = ["DARK", "LIGHT", "DARK"].map(
    (style) => `SystemBars.setStyle ${style}`,
  );
  expect(await heard("ios")).toEqual(calls);
  // The phone may refuse. That is no fault of the page.
  expect(await heard("ios", "SystemBars")).toEqual(calls);
});

test("Android hears the window's colour first, as Capacitor then paints it", async () => {
  expect(await heard("android")).toEqual(
    ["DARK", "LIGHT", "DARK"].flatMap((style) => [
      `PageTheme.set ${style}`,
      `SystemBars.setStyle ${style}`,
    ]),
  );
});

test("the clock stays light when the window behind it stays dark", async () => {
  expect(await heard("android", "PageTheme")).toEqual(
    ["DARK", "LIGHT", "DARK"].map((style) => `PageTheme.set ${style}`),
  );
});
