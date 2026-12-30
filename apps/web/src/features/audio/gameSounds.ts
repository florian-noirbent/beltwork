import type { GameMoment } from '../effects/gameMoments'

/** The names of the files in `files/`, whose `README.md` gives their source and licence. */
export type SoundFile =
  | 'build'
  | 'built'
  | 'click'
  | 'credits'
  | 'dock'
  | 'done'
  | 'factory'
  | 'fanfare'
  | 'freighter'
  | 'goal'
  | 'goods'
  | 'launch'
  | 'notice'
  | 'refused'
  | 'scan'
  | 'unlock'
  | 'warning'

export type GameSound = { file: SoundFile; volume: number }

/** For a press on a button or a link. */
export const CLICK_SOUND: GameSound = { file: 'click', volume: 0.25 }

/** Loud for what is rare, quiet for what repeats. */
export const MOMENT_SOUNDS: Record<GameMoment, GameSound> = {
  'action.done': { file: 'done', volume: 0.5 },
  'action.refused': { file: 'refused', volume: 0.4 },
  'credits.gained': { file: 'credits', volume: 0.3 },
  'goods.gained': { file: 'goods', volume: 0.4 },
  'banner.shown': { file: 'notice', volume: 0.4 },
  'warning.shown': { file: 'warning', volume: 0.6 },
  'goal.reached': { file: 'goal', volume: 0.7 },
  'session.completed': { file: 'fanfare', volume: 0.7 },
  'contracts.unlocked': { file: 'unlock', volume: 0.7 },
  'gift.opened': { file: 'unlock', volume: 0.7 },
  'purchase.delivered': { file: 'fanfare', volume: 0.7 },
  'vip.started': { file: 'fanfare', volume: 0.7 },
  'build.ordered': { file: 'build', volume: 0.5 },
  'build.finished': { file: 'built', volume: 0.7 },
  'tier.reached': { file: 'fanfare', volume: 0.7 },
  'factory.cycle': { file: 'factory', volume: 0.12 },
  'rig.launched': { file: 'launch', volume: 0.45 },
  'rig.returned': { file: 'dock', volume: 0.5 },
  'scan.done': { file: 'scan', volume: 0.6 },
  'freighter.sent': { file: 'freighter', volume: 0.45 },
  'course.set': { file: 'freighter', volume: 0.45 },
  'contract.paid': { file: 'credits', volume: 0.45 },
}
