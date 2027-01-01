# ADR-0018: The phone apps are the web client in Capacitor

- **Status:** Accepted
- **Date:** 2026-12-29
- **Roadmap decision:** none, decided by the owner on 2026-12-29
- **Supersedes:** none
- **Superseded by:** none

## Context

The game shall be in Google Play and the App Store. The web client already has a phone layout, and one
person maintains it. Both stores refuse an app that only shows a website, and Apple refuses one that
loads its code from a server.

The session of the web client is a cookie (`SameSite=Lax`, `HttpOnly`) of the game's own site. The page
of an app has an origin of its own, `capacitor://localhost` on iOS and `https://localhost` on Android,
so no request of it to the API carries that cookie.

## Decision

### 1. One web client, two native projects

`apps/mobile` holds a Capacitor project for Android and one for iOS. `npm run build:web` there builds
`apps/web` with `VITE_NATIVE_APP=true`, and the files travel inside the app. `isNativeApp()`
(`apps/web/src/native`) is the only switch between the two, and the code of the phones stays in that
folder. An app shows no landing page.

### 2. The session of an app is a bearer token

The API tells an app by its `Origin`, which a browser sets and no script can change (`APP_ORIGINS` of
the contracts). It then

- answers a sign-in with the signed token in the `x-session-token` header, and sets no cookie;
- reads the session from `Authorization: Bearer` only, and ignores a cookie;
- allows the origin in CORS and in the origin check of state-changing requests.

For every other origin it reads the cookie only and never sends the header, so a script of the web app
still cannot reach the token. The token, the `sessions` table and the rotation are the same for both.

The app keeps the token in the Keychain or encrypted with the Keystore, since the system may clear the
storage of the page and a guest who loses the token loses their station. For the same reason, an app
that cannot reach the API says so and tries again, where the web client shows the login page.
A phone whose secure storage refuses the token gets it in the storage of the page.

### 3. Live updates over `fetch`

`EventSource` sends no header, so an app reads the same stream with `fetch` (`FetchEventStream`). It
gives up a stream that stays quiet for longer than two heartbeats, because a phone changes networks.

### 4. The apps sell through their stores

Both stores refuse the payment form of Stripe for digital goods, so an app sells through the store of its
phone only ([ADR-0019](0019-app-store-purchases.md)). While that store is off, an app shows no price.
A player keeps the daily gift, and sees a subscription they have.

### 5. The phone keeps the notifications

When the player leaves an app, it leaves the phone a message for each group of rigs, freighters and
buildings that will be done (`StationNotifications`), and takes them back when the player returns. So no
push service and no device tokens are needed. The phone cannot know of what happens meanwhile: a trip
that a queue starts, or a message in the chat, sends none. Android may deliver a message up to about an
hour late, since the app does not ask for the permission to set exact alarms.

### 6. The phone's own sign-in with Google and Apple

Google refuses its web sign-in inside an app, so an app asks the phone for Google's ID token, which the
API verifies like the one of the website. Apple requires a second way that hides the player's email
beside Google's, so the iPhone app also offers Sign in with Apple.

On Android the login page also opens Google's sheet with the accounts of the phone by itself, once each
time the app starts. A player who closes it, or has just signed out, is left with the page. The plugin of
the sign-in button cannot open that sheet, so the Android project has a small plugin of its own for it.

The API stores no token of Apple. To end its access when a player deletes their account, as Apple
requires, the app asks for a new sign-in, as the website does, and sends its code with the deletion.

## Consequences

- A change of the web client reaches the apps with their next version only. **Every contract between
  the client and the API must therefore stay compatible with the versions that players still have.**
  When that is not possible, `MIN_APP_BUILD` turns the older apps off: each request carries the build
  number, and `426 app_outdated` makes the app ask for an update.
- `https://localhost` is also the origin of a page that someone serves on their own computer. Such a
  page gets no session: it has no cookie, and must bring a token.
- The app id `uk.nofl.beltwork` cannot change after the first publication.
- A browser on the same phone has a session of its own.

- A WebView without document start scripts, which only a phone that never updates it has, cannot run the
  app: Capacitor then starts its bridge with an inline script, which the Content-Security-Policy blocks.

## Alternatives considered

- **React Native or Flutter.** Every screen and canvas would be written twice.
- **Load the page from the game server inside the app.** The cookie would work, but the stores refuse
  such an app, and it would show nothing without a network.
- **`SameSite=None` cookies.** They would weaken the web client, and iOS blocks them as third-party
  cookies.
- **Send the requests from native code** (`CapacitorHttp`), with a native cookie store. It does not
  cover the live update stream.
