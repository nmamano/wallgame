/**
 * What the phone app does beyond the site: Android's back button, the phone's own
 * share sheet, two light touches, a screen that stays on, and our sounds beside the
 * player's own music. Loaded only in the app (on-phone.ts).
 *
 * It calls the app's plugins over Capacitor's bridge, as the start script does
 * (mobile/web/app-start.ts), so none of their code is in our files. A plugin that
 * the phone does not have is a warning in the log.
 */
import { toast } from "@/hooks/use-toast";

declare const Capacitor: {
  getPlatform(): "ios" | "android";
  nativePromise(
    plugin: string,
    method: string,
    options: unknown,
  ): Promise<unknown>;
  nativeCallback(
    plugin: string,
    method: string,
    options: unknown,
    listener: (event: { canGoBack: boolean }) => void,
  ): unknown;
};

const call = (plugin: string, method: string, options: unknown = {}) => {
  Capacitor.nativePromise(plugin, method, options).catch(console.warn);
};

/** What the player does on this page: useAppHold in app-update.ts. */
const currentUse = () => document.documentElement.dataset.appUse;

/** A second press of "back" in this time leaves the board. */
const SECOND_PRESS_MS = 2000;
let firstPress = -Infinity;

/** The dialog, drawer, menu or list of choices on top. */
const openWindow = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ":is([role=dialog], [role=listbox])[data-state=open]",
    ),
  ].at(-1);

/** A message (ui/toast.tsx), until it has left the screen. */
const isMessageShown = () =>
  document.querySelector("[data-toast-message]") !== null;

/**
 * Each of our windows closes by this key, but only the topmost layer gets it, and a
 * message is a layer too: then the window gets the next one. A window that must not
 * be closed stays ("Choose your name"); then the app goes away. But a window that
 * asks first does close: an invite waits for the server's answer before that.
 */
const closeWindow = async (window: HTMLElement) => {
  const isOpen = () => window.isConnected && window.dataset.state === "open";
  for (const end = Date.now() + 2000; isOpen() && Date.now() < end; ) {
    const isCovered = isMessageShown();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await new Promise((done) => setTimeout(done, isCovered ? 50 : 200));
    if (!isCovered) break;
  }
  if (isOpen() && !("backAsks" in window.dataset)) call("App", "minimizeApp");
};

/**
 * Android's back gesture starts at both edges of the screen, where our board is
 * too. So a finger that pulls a pawn can be a "back", and a game on this phone
 * would be lost: on a board in use the first press only asks.
 */
const goBack = (canGoBack: boolean, goHome: () => void) => {
  if (currentUse() === "work") return;
  const window = openWindow();
  // The window of a waiting invite says it itself: it is there before the server's
  // first message, and the board is in use only after that.
  const asks = window ? "backAsks" in window.dataset : currentUse() === "board";
  if (asks && Date.now() - firstPress > SECOND_PRESS_MS) {
    firstPress = Date.now();
    toast({
      description: "Press back again to leave",
      duration: SECOND_PRESS_MS,
    });
    return;
  }
  firstPress = -Infinity;
  if (window) void closeWindow(window);
  else if (location.pathname === "/") call("App", "minimizeApp");
  else if (canGoBack) history.back();
  else goHome();
};

/** Then the screen goes dark as usual, if nobody touches it. */
const AWAKE_MS = 10 * 60_000;

/** The screen stays on while a player thinks. */
const keepScreenOn = () => {
  let isOn = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (on: boolean) => {
    if (on === isOn) return;
    isOn = on;
    call("KeepAwake", on ? "keepAwake" : "allowSleep");
  };
  const update = () => {
    clearTimeout(timer);
    const isPlaying = currentUse() === "board";
    set(isPlaying);
    if (isPlaying) timer = setTimeout(() => set(false), AWAKE_MS);
  };
  update();
  new MutationObserver(update).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-app-use"],
  });
  window.addEventListener("pointerdown", update, { capture: true });
};

/** Once, at the start of the page. */
export const startPhone = (goHome: () => void) => {
  keepScreenOn();
  if (Capacitor.getPlatform() === "android")
    Capacitor.nativeCallback(
      "App",
      "addListener",
      { eventName: "backButton" },
      ({ canGoBack }) => goBack(canGoBack, goHome),
    );
  // iPhone: our sounds do not stop the player's own music, and silent mode is
  // silent. Not in TypeScript's list yet.
  const { audioSession } = navigator as Navigator & {
    audioSession?: { type: string };
  };
  if (audioSession) audioSession.type = "ambient";
};

/**
 * Opens the phone's share sheet. True when it was there, also when the player
 * closed it; then there is nothing more to say.
 */
export const share = (url: string): Promise<boolean> =>
  Capacitor.nativePromise("Share", "share", { url }).then(
    () => true,
    (error: unknown) => {
      if (/cancel/i.test(String((error as Error)?.message))) return true;
      console.warn(error);
      return false;
    },
  );

/** The player's own wall goes onto the board. */
export const feelWall = () => call("Haptics", "impact", { style: "LIGHT" });

export const feelGameEnd = (hasWon: boolean) =>
  hasWon
    ? call("Haptics", "notification", { type: "SUCCESS" })
    : call("Haptics", "impact", { style: "MEDIUM" });
