# Phone apps: the plan

One Capacitor 9 project around the same React frontend, with the web files in
the app. iOS 17.4 or newer, Android 8 or newer. Store rules: official pages, read
2026-12-25.

## 1. Sign-in

**Our server keeps the Kinde login, and the app gets our own session token.** The
app's pages come from `capacitor://localhost` or `https://localhost`, so our
`SameSite=Lax` cookies never arrive.

1. The app makes a random verifier and opens `/api/app/login?challenge=<SHA-256>`
   in the system's sign-in sheet (`ASWebAuthenticationSession`, Custom Tab).
   Google refuses an embedded web view; Apple refuses a jump to the full browser.
   Kinde is asked for a fresh login, so a second person on the phone does not get
   the first one's account.
2. Kinde returns to today's `/api/callback`. The login whose own `state` cookie
   matches decides: site or app. No match is today's error. The app branch sets
   no site cookie, and fails if it gets no user.
3. The callback drops the Kinde tokens and sends a one-time code (60 s, bound to
   the challenge) to `https://wallgame.io/app/auth`, which only our signed app may
   open. **The production server never sends a code to a custom scheme**, because
   any app can claim one. In a browser, that address is a bare page with an "Open
   Wall Game" button: no analytics, no referrer, no cache.
4. The app takes a code only for a login it started, and swaps code and verifier
   for a session token. The server keeps the token's hash in `app_sessions` (90
   days, renewed by use, ended by log-out or deletion).

The page's side is `frontend/src/lib/phone-login.ts`, the phone's side is the plugin
"Login" (`PhoneLogin.java`, `PhoneLogin.swift`).

- **Where the token is.** iPhone: the Keychain, for this phone only. It survives the
  deletion of the app, so a new install deletes it first. Android: a private file that
  no backup takes, and not Keystore, which loses its keys on some phones. Android's
  backup is off for the whole app: the updater's builds would be wrong on a new phone.
- **"Cannot read now" is not "a guest".** An iPhone before its first unlock cannot read
  the token. Then requests fail as without a network.
- **Only `/api/me` can end a login in the app.** Any other 401 makes the app ask there.
- **The sign-in window stays open while the player looks up the code in the mail app.**
  So `MainActivity` must not be `singleTask`, and `LoginReturn` takes the address.
- **The token is in no log of a release build:** Capacitor writes the plugin calls down
  only in debug builds. Never set its `loggingBehavior` to "production".
- If the iPhone app ever gets a background mode (push), look at `forgetOlderInstall`
  again: a page that runs before the phone's first unlock could delete a good login.
- After a log-out in the app, the phone's browser still knows the person at Kinde. The
  app asks again each time, but "Log in" on the site in that browser does not.

| What changes | How |
| --- | --- |
| REST | One function answers "who is this": the `Authorization` header, else the cookie. From an app origin, cookies never count, on sockets too. CORS for the two app origins, without credentials. |
| WebSockets | A ticket by REST (one use, 30 s) in the socket's address, hidden in every log. A bad ticket refuses the socket. |
| Origin check | The app origins get their own check. `createWsOriginCheck` also guards log-out, so it stays as it is. |
| Addresses | One `siteOrigin()` for the API, sockets, share links, log-in and log-out. On the site it returns what it returns today. |
| Page policy | The app build gets our CSP as a meta tag. |

**At Kinde:** no new callback address. Add "Sign in with Apple": we offer Google
and email, and neither lets a player hide the email address (guideline 4.8).
Fallback: only the email login in the app.

## 2. Old apps against a new server

**The app plays online only with the exact web build that the server runs.** A
deploy ends or waits for every online game, so no game crosses two builds. Nobody
has to judge if a change is compatible, and a rollback works too.

- The app bundle is in the same image as the server. Its build id is made by the
  build, and the answer that names it (`/app/build.json`) is never cached. Each app
  request on `/api` and each socket carries the app's id; if they differ, the
  server answers "update needed" (409, or the close code 4426).
- The app looks for a new build at its start and when the server says "update
  needed". It loads only the changed files (all of them: about 8 MB, half of it the one
  song that the app has) from `/app/files/<hash>/<name>`, checks their hash and restarts its
  pages. Then it opens the page where the player was.
- **It never restarts while a page says "do not restart".** The page itself says it
  (`useAppHold` in `frontend/src/lib/app-update.ts`), because an address does not
  show if there is something to lose: a local game, a running online game, a board
  in use. A new page with a board needs this mark.
- One try per build id. A build that does not start is remembered and not loaded
  again; the app returns to the one before and shows a message.
- The bundle names the oldest app version it can run in. We raise it only when the
  new version is live in both stores. An older app shows "please update".
- Without a match these still work: offline play, the update check, log-out and
  account deletion.
- Before each deploy, `mobile/test/app-check.ts` starts the app's files in Chrome.
  Both phones test a commit only when it changes a file that the start depends on
  (`mobile/start-depends-on.txt`). A phone that went back to the build before
  reports the failed build with its next look, and the server logs it
  (`[app-look]`).

Tool: `@capgo/capacitor-updater` with our own server. Task 2 proved it on an
Android emulator and an iOS simulator (2026-12-25): after each kind of bad build
in the test the phone goes back to the build before and plays without a server.
The cases are in `mobile/test/updates.ts`; the workflow "Mobile" runs them. One
known exception: an iPhone trusts a build that lacks a file which the build
before had under the same name, until the next start of the app. Its repair still
loads then.

**Limit from Apple.** The license allows downloaded web code (3.3.1 B), but no
"additional features" outside the App Store (3.3.1 C, guideline 2.5.2). So an
update carries fixes and contract changes, and a new feature stays off in the app
until the next store version: one list, feature and first app version. If a
reviewer still objects, the app shows "please update" instead.

## 3. More than a website (Apple 4.2)

**First version:** the app starts and plays with no network (two players on one
phone, and the solo campaign, whose bots run in the page), haptics, the system
share sheet, and links that open the app.

What only the app does is in `frontend/src/lib/phone.ts`, called through `onPhone`, so
the site never loads it. A page that touches an edge of the screen adds `--edge-top`
or `--edge-bottom` (`frontend/src/index.css`): the size of the phone's clock or home
bar, and 0 on the site. The phone tests are `edges.ts` and `feel.ts` in
`mobile/test`, and `mobile/ios-ui-test`.

**Can wait:** notifications ("opponent found", "your move"), which come next if
Apple refuses the first version, and a stronger offline bot.

## 4. Site work that comes first

**Account deletion**, on the profile page, which the app shows too. Google also
wants a web address for it: `/privacy#delete-account`. The steps, and what repairs
a stop halfway, are in `server/account-deletion.ts`.

- The account, its login link, settings, ratings, votes and progress are deleted.
  Backups lose them when they expire; the privacy page says after how long.
- **Past games stay**: they are the opponent's too. The seat loses the account
  link and the browser id, and its name becomes "Deleted player", a name that
  nobody can choose.
- A game in progress is resigned. All app sessions end.
- Kinde's user is deleted through its API, with a machine key for that right.
- A marker of the deleted login stays until Kinde confirms and old tokens have
  ended. While it stands, that login gets "deleted" and no new account. Without
  it, a tab that is still open would make a new account at once.

**No chat in the app** in the first version: Apple calls "random or anonymous chat"
unwelcome, and our guests chat with strangers. The server sends the app no chat and
takes none from it. Who writes to an opponent in the app reads "This player cannot
see chat.", and the text stays in the field.

**Players' names have four things**, because both stores ask for them for
everything that players write for others, with no exception for an app without chat
(Apple 1.2, Google's user content policy, read again 2026-12-26):

- a report. We save the name, how often it was reported and our decision, until 30
  days after the decision, and never who reported it. Somebody must read them: the
  bot monitor sends an alert, and `scripts/name-decision.ts` shows them and writes
  the decision. `server/name-reports.ts` has the steps that replace a name;
- a block, on the player's own device: it hides that name and its open games;
- a filter for new names (`shared/domain/player-name.ts`, `server/name-words.ts`).
  No request for a game carries a name, so the settings route is the only way in;
- the terms, accepted before the first name.

Names of other people's bots pass no filter, so the app shows "Custom bot" for them.
A new official bot must be in the list of `frontend/src/lib/shown-name.ts`.

## 5. Links and privacy

- `/game/*` and `/puzzles/*` open the app through two files on our server. They
  need the Apple team id and the Android signing key.
- No Google Analytics in the app: the tag loads only on wallgame.io. The server
  counts app games.

## 6. Rights check

The list goes to Wall Game PM, not in this public file. The app build copies only
files on an allow-list, so an undecided file cannot ship by accident.

## 7. Tasks, in order

Store accounts for Apple and Google: start now, they have the longest wait. A
personal Google account also needs 12 testers for 14 days. Each task ships alone.
A site visitor sees only 5 and 6.

1. First app that starts on both phones.
2. Prove the updater on both phones: our server, changed files only, a bad build.
3. One place for site, API and socket addresses.
4. "Who is this" in one function; app sessions, tickets, CORS, app origins.
5. Account deletion, with its text on the privacy page.
6. Reports, block, filter and terms for players' names, also without chat.
7. App bundle per deploy, the exact-build check, "please update". A deploy that
   changes a file of `mobile/start-depends-on.txt` needs a green run of the
   workflow "Mobile" first: a fault in the update check could keep phones on a
   build for ever.
8. Sign-in on both phones, against a test server; guest games move to a new
   account, as on the site; no kept login after log-out.
9. Offline start, haptics, share sheet, back button, safe areas, page policy.
10. Link files and the production sign-in return. _Needs both store accounts._
11. "Sign in with Apple" at Kinde: hidden email, token revoked at deletion.
    _Needs the Apple account._
12. The apps' part of the privacy page, store pages, test groups, review. On a
    real phone, tap "Open the store" in the message "Please update the app".

Sources: [Apple guidelines](https://developer.apple.com/app-store/review/guidelines/)
(of 2026-10-16), [Apple license](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/),
[Apple on deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/),
[Google on deletion](https://support.google.com/googleplay/android-developer/answer/13327111),
[Google on user content](https://support.google.com/googleplay/android-developer/answer/9876937)
