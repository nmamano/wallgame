# The phone apps

One Capacitor project around `frontend/`, for iPhone and Android. The plan and
its reasons: `info/mobile-apps.md`.

- `sh mobile/test/build-web.sh android` (or `ios`): from a clean checkout to a
  native project that holds the web files. After that, a change in `frontend/`
  needs `bun run build:web && bun run cap sync` in this folder.
- `build-app.ts` makes the app's web files (`dist/`) from the site's: it adds
  `web/app-start.ts`, which keeps the app on the server's web build and lets a
  new build stay only when it starts well.
- `android/`, `ios/`: the native projects. Capacitor made them; we keep them in
  git and change them by hand.
- `test/`, `ios-ui-test/`: one local game by touch, and the proof of the updates
  with good and bad builds, on both phones. The workflow
  `.github/workflows/mobile.yml` runs it on an emulator and a simulator, on a
  push to a `mobile/*` branch or by hand.
