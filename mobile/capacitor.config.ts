import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "io.wallgame.app",
  appName: "Wall Game",
  // The site's files with the app's start script: mobile/build-app.ts.
  webDir: "dist",
  backgroundColor: "#030819",
  plugins: {
    SystemBars: {
      // Light icons on our dark page, until web/system-bars.ts knows the theme.
      style: "DARK",
      // What our page says (build-app.ts). Android needs it before the page is
      // there, or the page jumps at the start.
      initialViewportFitValueHint: "cover",
    },
    // The iPhone test's own way back from the sign-in window (PhoneLogin.swift).
    Login: process.env.APP_TEST_SERVER
      ? { testScheme: "io.wallgame.app.test" }
      : {},
    CapacitorUpdater: {
      // web/app-start.ts checks, loads and changes builds, not the plugin.
      autoUpdate: "off",
      // By default the plugin reports each phone to its maker's server.
      statsUrl: "",
      channelUrl: "",
      updateUrl: "",
      // Our build ids are hashes. The plugin would read "0b8d..." as version 0
      // and refuse that build, as it is below the app's version 1.0.
      builtinMinimum: false,
      // How long a new build may take to report "ready" before the phone goes
      // back to the build before. A bad build costs one wait of this length; a
      // good build that goes back on a slow phone costs that person all online
      // play. So the limit is far above a slow start and not close to it: from
      // the load to "ready" the emulator took about 1 s, and 4.9 s with the
      // page's processor slowed down 20 times (mobile/test/updates.ts, times
      // from the phone's log, 2026-12-25).
      appReadyTimeout: 60_000,
      // Only the test's own server has no https.
      httpsOnly: !process.env.APP_TEST_SERVER,
    },
  },
};
export default config;
