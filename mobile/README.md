# The phone apps

One Capacitor project around `frontend/`, for iPhone and Android. The plan and
its reasons: `info/mobile-apps.md`.

- `sh mobile/test/build-web.sh android` (or `ios`): from a clean checkout to a
  native project that holds the web files. After that, a change in `frontend/`
  needs `bun run build:web && bun run cap sync` in this folder.
- `android/`, `ios/`: the native projects. Capacitor made them; we keep them in
  git and change them by hand.
- `test/`, `ios-ui-test/`: one local game by touch, on both phones. The workflow
  `.github/workflows/mobile.yml` runs it on an emulator and a simulator, on a
  push to a `mobile/*` branch or by hand.
