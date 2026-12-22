import type { Random01 } from '@beltwork/domain'

/** Something a bot does at an instant of its session. */
export interface SessionEvent {
  readonly at: number
  readonly kind: 'act' | 'chat'
}

/**
 * Spreads the acts and the looks at the chat of a session. The first act is at the start. The
 * session is cut in as many equal parts as there are other acts, with one at a random instant of
 * each, so that a bot looks at its station through the whole session but never like clockwork.
 * The chat looks come at random instants.
 *
 * @returns The events, in time order, all in `[startsAt, endsAt]`.
 */
export function scheduleSession(input: {
  readonly startsAt: number
  readonly endsAt: number
  readonly acts: number
  readonly chats: number
  readonly random: Random01
}): SessionEvent[] {
  const { startsAt, endsAt, acts, chats, random } = input
  const length = endsAt - startsAt
  const later = Math.max(0, acts - 1)
  const events: SessionEvent[] = [{ at: startsAt, kind: 'act' }]
  for (let part = 0; part < later; part += 1) {
    events.push({ at: startsAt + Math.floor((length * (part + random())) / later), kind: 'act' })
  }
  for (let look = 0; look < chats; look += 1) {
    events.push({ at: startsAt + Math.floor(length * random()), kind: 'chat' })
  }
  return events.sort((left, right) => left.at - right.at)
}
