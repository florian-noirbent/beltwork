import type { StagePoint } from './effectsStage'
import type { GameMoment } from './gameMoments'

/** Where on the page a gain came from, such as the factory that made the goods. */
export type GainOrigin = { at: StagePoint; moment: GameMoment }

type FindGainOrigin = (good: 'credits' | (string & {})) => GainOrigin | null

let findOrigin: FindGainOrigin | null = null

/** For a page that shows where gains come from. Returns the function that ends it. */
export function showGainOrigins(find: FindGainOrigin): () => void {
  findOrigin = find
  return () => {
    if (findOrigin === find) {
      findOrigin = null
    }
  }
}

/** `null` when the page does not know. */
export const findGainOrigin: FindGainOrigin = (good) => findOrigin?.(good) ?? null
