import { App } from '@capacitor/app'

let build: Promise<string> | null = null

/** The build number of the installed app, by which the stores order its versions. */
export function readAppBuild(): Promise<string> {
  build ??= App.getInfo().then((info) => info.build)
  return build
}
