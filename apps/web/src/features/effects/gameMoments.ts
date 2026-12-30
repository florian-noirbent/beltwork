/**
 * What just happened to the player, by name. Whoever knows of it announces it, and whoever answers
 * to it, such as the sound effects, listens. It is announced whatever the motion preference.
 */
export type GameMoment =
  | 'action.done'
  | 'action.refused'
  | 'credits.gained'
  | 'goods.gained'
  | 'banner.shown'
  | 'warning.shown'
  | 'goal.reached'
  | 'session.completed'
  | 'contracts.unlocked'
  | 'gift.opened'
  | 'purchase.delivered'
  | 'vip.started'
  | 'build.ordered'
  | 'build.finished'
  | 'tier.reached'
  | 'factory.cycle'
  | 'rig.launched'
  | 'rig.returned'
  | 'scan.done'
  | 'freighter.sent'
  | 'course.set'
  | 'contract.paid'

type MomentListener = (moment: GameMoment) => void

const listeners = new Set<MomentListener>()

export function announceMoment(moment: GameMoment): void {
  listeners.forEach((listener) => {
    try {
      listener(moment)
    } catch (error) {
      // What answers to a moment must not break the action that caused it.
      reportError(error)
    }
  })
}

/** Returns the function that stops listening. */
export function onMoment(listener: MomentListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
