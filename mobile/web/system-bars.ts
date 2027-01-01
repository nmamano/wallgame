/**
 * The phone draws its clock and its icons over our page (--edge-top in
 * frontend/src/index.css), so they need the colour that the page's theme needs:
 * light ones on the dark theme, dark ones on the light theme. The app starts with
 * light ones (capacitor.config.ts).
 */
declare const Capacitor: {
  nativePromise(
    plugin: "SystemBars",
    method: "setStyle",
    options: { style: "DARK" | "LIGHT" },
  ): Promise<unknown>;
};

/**
 * Does the page reach under the clock? On Android only from web view 140 on: with
 * an older one, Capacitor puts the page between the phone's bars, and our dark
 * window is behind the clock on both themes (android/app/src/main/res/values).
 */
export const isUnderClock = (userAgent: string) => {
  const android = /Android.* Chrome\/(\d+)/.exec(userAgent);
  return !android || Number(android[1]) >= 140;
};

/** Tells the phone the page's theme, now and after each change of it. */
export const followTheme = () => {
  // frontend/src/components/theme-provider.tsx sets the class.
  const page = document.documentElement;
  let told: string | undefined;
  const tell = () => {
    const style =
      page.classList.contains("light") && isUnderClock(navigator.userAgent)
        ? "LIGHT"
        : "DARK";
    if (style === told) return;
    told = style;
    // The colour of the clock is never worth a fault of the page.
    Capacitor.nativePromise("SystemBars", "setStyle", { style }).catch(
      console.warn,
    );
  };
  tell();
  new MutationObserver(tell).observe(page, {
    attributes: true,
    attributeFilter: ["class"],
  });
};
