import type { Random01 } from '@beltwork/domain'

interface SessionEvent {
  readonly at: number
  readonly kind: 'act' | 'chat'
}

/**
 * The first act is at the start. The others come at a random instant of equal parts of the session,
 * so that a bot plays through the whole session but never like clockwork.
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
