# The phone apps

One Capacitor project around `frontend/`, for iPhone and Android. The plan and
its reasons: `info/mobile-apps.md`.

- `sh mobile/test/build-web.sh android` (or `ios`): from a clean checkout to a
  native project that holds the web files. After that, a change in `frontend/`
  needs `bun run build:web && bun run cap sync` in this folder.
- `build-app.ts` makes the app's web files (`dist/`) from the site's: it adds
  `web/app-start.ts`, which keeps the app on the server's web build and lets a
  new build stay only when it starts well. The server's image makes them too
  (`Dockerfile`), and the server gives them to the phones.
- `public-files.ts`: which files of `frontend/public` go into the app. A new one
  needs a line there.
- `start-depends-on.txt`: a deploy that changes one of these files needs a green
  run of the workflow "Mobile" for its commit.
- `bun mobile/test/app-check.ts`, from the root: does the app start with `dist/`,
  and does it restart at the right moment? In Chrome, about 20 seconds.
- `android/`, `ios/`: the native projects. Capacitor made them; we keep them in
  git and change them by hand.
- `test/`, `ios-ui-test/`: one local game by touch, and the proof of the updates
  with good and bad builds, on both phones. On Android also: the song stops
  while the app is off the screen. The workflow
  `.github/workflows/mobile.yml` runs it on an emulator and a simulator, on a
  push to a `mobile/*` branch or by hand.
