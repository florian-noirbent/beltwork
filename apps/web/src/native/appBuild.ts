import { App } from '@capacitor/app'

let build: Promise<string | null> | null = null

/**
 * The build number of the installed app, by which the stores order its versions. `null` when it
 * cannot be read, as for the page of the app opened in a browser: the game must still work then.
 */
export function readAppBuild(): Promise<string | null> {
  build ??= App.getInfo().then(
    (info) => info.build,
    () => null,
  )
  return build
}
