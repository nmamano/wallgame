/**
 * The phone draws its clock and its icons over our page (--edge-top in
 * frontend/src/index.css), so they need the colour that the page's theme needs:
 * light ones on the dark theme, dark ones on the light theme. The app starts with
 * light ones (capacitor.config.ts).
 */
declare const Capacitor: {
  getPlatform(): "ios" | "android";
  nativePromise(
    plugin: "SystemBars" | "PageTheme",
    method: "setStyle" | "set",
    options: { style: "DARK" | "LIGHT" },
  ): Promise<unknown>;
};

const setBars = async (style: "DARK" | "LIGHT") => {
  // First the window: with an old web view it is behind the clock, not our page
  // (android/.../PageTheme.java). Without it the clock keeps its colour.
  if (Capacitor.getPlatform() === "android")
    await Capacitor.nativePromise("PageTheme", "set", { style });
  await Capacitor.nativePromise("SystemBars", "setStyle", { style });
};

/** Tells the phone the page's theme, now and after each change of it. */
export const followTheme = () => {
  // frontend/src/components/theme-provider.tsx sets the class.
  const page = document.documentElement;
  let told: string | undefined;
  const tell = () => {
    const style = page.classList.contains("light") ? "LIGHT" : "DARK";
    if (style === told) return;
    told = style;
    // The colour of the clock is never worth a fault of the page.
    setBars(style).catch(console.warn);
  };
  tell();
  new MutationObserver(tell).observe(page, {
    attributes: true,
    attributeFilter: ["class"],
  });
};
