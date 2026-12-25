# Phone apps: the plan

One Capacitor 9 project around the same React frontend, with the web files in
the app. Store rules: official pages, read 2026-12-25. Nothing is built yet.

## 1. Sign-in

**Choice: our server keeps the Kinde login, and the app gets our own session
token.** The app's pages come from `capacitor://localhost` (iPhone) or
`https://localhost` (Android), so our `SameSite=Lax` cookies never arrive.

1. The app makes a random verifier and opens
   `/api/app/login?challenge=<its SHA-256>` in the system's sign-in sheet
   (`ASWebAuthenticationSession`; a Custom Tab on Android). Google refuses
   an embedded web view, and Apple calls a jump to the full browser "not
   appropriate".
2. Kinde returns to today's `/api/callback`. The app's login uses its own
   cookie names, so a site login in the same browser stays as it is.
3. The callback drops the Kinde tokens and sends a one-time code (60 s, bound to
   the challenge) to `https://wallgame.io/app/auth`, a link that only our signed
   app may open. Only test builds use a custom scheme: any Android app can claim
   one.
4. The app swaps code and verifier for a random session token, kept in Keychain
   or Keystore. The server keeps its hash in a new table, `app_sessions` (90
   days, renewed by use, ended by log-out or deletion).

| What changes | How |
| --- | --- |
| REST | One function answers "who is this": the `Authorization` header first, else the cookie. A request from an app origin never uses cookies. CORS for the two app origins only, without credentials. |
| WebSockets | A page cannot set a header on a socket. The app asks for a ticket by REST (one use, 30 s) and adds it to the socket's address. The log hides it, as it hides `token` today. |
| Origin check | The two app origins become a constant next to `https://wallgame.io`. `ws-origin.ts` refuses `capacitor://` today. |
| Addresses | `siteOrigin()` replaces `window.location.origin` (9 places) and the `/` of the API client. On the site it returns what it returns today. |

**Not chosen:** Kinde tokens in the app: a second Kinde client, token refresh in
the app, and no way for us to end a session.

**At Kinde:** no new callback address. Add "Sign in with Apple": we offer Google
and email today, and neither lets a player hide the email address, which
guideline 4.8 asks for. It needs the Apple developer account.

## 2. Old apps against a new server

**Choice: the app plays online only with the web build that the server runs.** A
deploy waits until no game is in progress, so no game ever crosses two builds.

- Every deploy publishes its web build as an app bundle with an id. Each app
  request carries the id of the app's build. If they differ, the server answers
  "update needed" before it reads the request.
- The app loads the new files, checks their hash, and restarts its pages. It
  asks at the start, on return to the front, and before a game. Code is about
  2 MB before compression; drawings and sounds stay in the app. A build that
  does not start is dropped for the one before it.
- The bundle names the oldest app version it can run in. An older app shows
  "please update" with a store link. Offline play never asks.

An exact match beats a hand-kept "compatible since" number: nobody judges each
change, and a rollback works too. Tool: `@capgo/capacitor-updater` with our own
server. Task 6 must prove it.

**Limit from Apple.** The license allows downloaded web code that keeps the app's
purpose (3.3.1 B), but no "additional features" outside the App Store (3.3.1 C;
guideline 2.5.2 is alike). So the update carries fixes and contract changes, and
a new feature stays off in the app until the next store version: one list,
feature and first app version. A reviewer can still object. Then the app loses
the silent update and shows "please update" more often.

## 3. More than a website (Apple 4.2)

**First version:** the app starts and plays with no network (two players on one
phone, and the solo campaign, whose bots run in the page), haptics, the system
share sheet, and links that open the app.

**Can wait:** notifications ("opponent found", "your move"). They need push keys,
a table of devices and a permission question. They come next if Apple refuses the
first version under 4.2. A stronger offline bot also waits: today's only walk and
place no walls.

## 4. Site work that comes first

**Account deletion**, on the profile page, which the app shows too. Google also
wants a web address for it.

- The account, its login link, settings, ratings, votes and progress are deleted.
- **Past games stay**: they are the opponent's too. The seat loses the account
  link and the browser id, and its name becomes "Deleted player".
- A game in progress is resigned. All app sessions end.
- Kinde's user is deleted through its API, with a machine key for that one right.
  A failed call is kept and tried again. Open: does Kinde also revoke the Apple
  token, as Apple asks?

**Report and block** (Apple 1.2, Google's user content policy). We store no chat,
so the server keeps the last 20 lines of a running game in memory, and a report
saves them. A report can also name a player's name. Block hides a player's chat
and lobby games, by account, or by browser id for a guest; that id is never sent
to the other player. Google also wants the terms accepted before the first
message: one line at the chat box. Somebody must read the reports.

## 5. Links, screen, back button, privacy

- `/game/*` and `/puzzles/*` open the app through two files on our server. They
  need the Apple team id and the Android signing key.
- Safe areas: `env(safe-area-inset-*)` in the page frame, only in the app build.
- Android's back button goes back one page, leaves the app on the first page, and
  asks first in a running game.
- No Google Analytics in the app: the tag loads only on wallgame.io. The server
  counts app games. The privacy page gets a part about the apps and the new
  deletion rule; both stores get the same facts.

## 6. Rights check

The list goes to Wall Game PM, not in this public file. The app build copies only
files on an allow-list, so an undecided file cannot ship by accident.

## 7. Tasks, in order

Each ships alone. A site visitor sees only 4 and 5.

1. First app that starts on both phones (branch only).
2. `siteOrigin()` and one place for API and socket addresses.
3. "Who is this" in one function; app sessions, tickets, CORS, origins.
4. Account deletion.
5. Report, block, terms line.
6. App bundle per deploy, the exact-build check, "please update".
7. Sign-in sheet in the app, on both phones.
8. Offline start, haptics, share sheet, back button, safe areas.
9. Link files and the store sign-in return. _Needs both store accounts._
10. "Sign in with Apple" at Kinde. _Needs the Apple account._
11. Store pages, privacy answers, test groups, review.

## Sources

[Apple guidelines](https://developer.apple.com/app-store/review/guidelines/) (of 2026-10-16) ·
[Apple license](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/) ·
[Apple on deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/) ·
[Google on deletion](https://support.google.com/googleplay/android-developer/answer/13327111) ·
[Google on user content](https://support.google.com/googleplay/android-developer/answer/9876937) ·
[Google on code updates](https://support.google.com/googleplay/android-developer/answer/9888379) ·
[Android API 36](https://developer.android.com/google/play/requirements/target-sdk)
