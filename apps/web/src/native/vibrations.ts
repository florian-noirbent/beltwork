import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics'
import { isAudioOn } from '../features/audio/audioSettings'
import { type GameMoment, onMoment } from '../features/effects/gameMoments'

type Vibration = {
  /** A stronger one plays over a weaker one of the same instant. */
  strength: number
  play: () => Promise<void>
}

const result: Vibration = {
  strength: 1,
  play: () => Haptics.impact({ style: ImpactStyle.Light }),
}
const refusal: Vibration = {
  strength: 2,
  play: () => Haptics.notification({ type: NotificationType.Error }),
}
const reward: Vibration = {
  strength: 2,
  play: () => Haptics.impact({ style: ImpactStyle.Medium }),
}
const bigMoment: Vibration = {
  strength: 3,
  play: () => Haptics.notification({ type: NotificationType.Success }),
}

/** What the game does by itself again and again, such as a cycle of a factory, is not here. */
const MOMENT_VIBRATIONS: Partial<Record<GameMoment, Vibration>> = {
  'action.done': result,
  'action.refused': refusal,
  'build.ordered': result,
  'rig.launched': result,
  'freighter.sent': result,
  'scan.done': result,
  'goal.reached': reward,
  'gift.opened': reward,
  'build.finished': reward,
  'rig.returned': reward,
  'contract.paid': reward,
  'session.completed': bigMoment,
  'contracts.unlocked': bigMoment,
  'purchase.delivered': bigMoment,
  'vip.started': bigMoment,
  'tier.reached': bigMoment,
}

/** Moments closer than this count as one. */
const SAME_INSTANT_MS = 300

/** Lets the phone vibrate for what happens in the game. Returns the function that stops it. */
export function startVibrations(): () => void {
  let last = { atMs: -Infinity, strength: 0 }
  return onMoment((moment) => {
    const vibration = MOMENT_VIBRATIONS[moment]
    if (
      vibration === undefined ||
      !isAudioOn('vibration') ||
      document.visibilityState === 'hidden'
    ) {
      return
    }
    const atMs = performance.now()
    if (atMs - last.atMs < SAME_INSTANT_MS && vibration.strength <= last.strength) {
      return
    }
    last = { atMs, strength: vibration.strength }
    // A device that cannot vibrate, such as a tablet, may refuse.
    vibration.play().catch(() => undefined)
  })
}
