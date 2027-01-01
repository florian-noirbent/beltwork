# Beltwork for Android and iOS

The web client (`apps/web`) in two native projects of [Capacitor](https://capacitorjs.com/docs).
[ADR-0018](../../docs/adr/0018-phone-apps.md) says why, and how an app signs in.

| Path                      | What it is                                                               |
| ------------------------- | ------------------------------------------------------------------------ |
| `capacitor.config.ts`     | App id, name, colours and plugin settings                                |
| `scripts/build-web.mjs`   | Builds the web client into `www`                                         |
| `scripts/build-icons.mjs` | Draws the icons and splash images from the game's art                    |
| `android/`, `ios/`        | The native projects. `cap sync` writes the plugin lists and copies `www` |
| `../web/src/native`       | The code of the web client that runs in the apps only                    |

## Build

You need Node (`.nvmrc`). Android also needs Java 21 and the Android SDK, platform 37 (`ANDROID_HOME`).
iOS needs a Mac with Xcode 27. Run `npm ci` at the root, then here:

```sh
npm run sync                                  # the public server
BELTWORK_SERVER_URL=http://localhost:3000 npm run sync   # another one
(cd android && ./gradlew assembleDebug)       # android/app/build/outputs/apk/debug
npm run open:ios                              # then Run in Xcode
```

The variables `APP_BUILD_NUMBER` and `APP_VERSION` number an Android build (on iOS, the build settings
`CURRENT_PROJECT_VERSION` and `MARKETING_VERSION`). The app sends its build number to the API, which can
refuse old ones (`MIN_APP_BUILD`).

On iOS the app needs a signature to use the Keychain, an ad hoc one in a simulator. A build with
`CODE_SIGNING_ALLOWED=NO` cannot keep the player signed in.

Run `npm run sync` again after every change of the web client or of a plugin.

`http://localhost:3000` is the computer itself for the iOS simulator. An Android device reaches it after
`adb reverse tcp:3000 tcp:3000`, in a debug build only.

## Sign-in

`ios/App/SignIn.xcconfig` turns on Google and Apple sign-in, for both apps. Google is on for Android. The
iOS app offers an email and a password only.

- **Google.** In the Google Cloud console, in the project of the website's client id: a client id of
  type Android with the package `uk.nofl.beltwork` and the SHA-1 of the signing key, and one of type iOS
  with the same bundle id. Android needs one for each key: the upload key and every one that Play App
  Signing lists, the earlier and the post-quantum ones included. A debug build needs one for its own
  debug key, so Google refuses the sign-in in the debug app of the continuous builds, whose key is new
  each time. The file takes the website's client id and the one of iOS; the Android ones only have to
  exist.
- **Apple.** On iPhones and iPads only, and required there beside Google. It needs the settings of
  [docs/deployment.md](../../docs/deployment.md), "Sign in with Apple", on the server too. Before the first
  release, put Apple's own logo file in `PhoneSignInButton.tsx`, which Apple requires.

With Google on, the Android app also opens Google's sheet with the accounts of the phone by itself, for a
signed-out player, once each time it starts (`GoogleAccountOfferPlugin.java`).

## Icons and splash screen

`npm run build:icons` draws them into both native projects. Run it after changing the script or its art
(which needs Git LFS), and commit the images. Only the small icon of Android's notifications is drawn by
hand (`ic_notification.xml`).

## Add a plugin

Install it in this workspace, which puts it in the native projects, and in `@beltwork/web` too when the
web client calls it. Then run `npm run sync` and commit the lists that it changed.

## Continuous builds

`.github/workflows/mobile.yml` builds both apps on GitHub's runners when a change touches them, and
starts the iOS app in a simulator. Started by hand, it also puts the game's art in, and takes the
address of a server. The apps are for testing: they are not signed for a store.
`mobile-release.yml` builds the signed ones ([docs/deployment.md](../../docs/deployment.md), "The builds
for the stores").
