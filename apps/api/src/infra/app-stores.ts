import type { Clock } from '../clock.js'
import type { Env } from '../env-schema.js'
import type { AppStores } from '../types/api.js'
import { createAppleStore } from './apple-store.js'
import { createGooglePlay } from './google-play.js'

export function createAppStores(env: Env, clock: Clock): AppStores {
  return { apple: createAppleStore(env), google: createGooglePlay(env, clock) }
}
