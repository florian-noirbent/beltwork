import { describe, expect, it } from 'vitest'
import { constantRandom, seededRandom } from '../test-support/session.js'
import { scheduleSession } from './schedule.js'

describe('scheduleSession', () => {
  it('acts at once, then once in every equal part of the session', () => {
    const events = scheduleSession({
      startsAt: 1000,
      endsAt: 1400,
      acts: 5,
      chats: 0,
      random: constantRandom(0.5),
    })
    expect(events.map(({ at }) => at)).toEqual([1000, 1050, 1150, 1250, 1350])
  })

  it('keeps the order and the bounds, and mixes in the looks at the chat', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const events = scheduleSession({
        startsAt: 0,
        endsAt: 1000,
        acts: 4,
        chats: 3,
        random: seededRandom(seed),
      })
      const times = events.map(({ at }) => at)
      expect(times).toEqual([...times].sort((left, right) => left - right))
      expect(times.every((at) => at >= 0 && at <= 1000)).toBe(true)
      expect(events[0]).toEqual({ at: 0, kind: 'act' })
      expect(events.filter(({ kind }) => kind === 'chat')).toHaveLength(3)
      expect(events.filter(({ kind }) => kind === 'act')).toHaveLength(4)
    }
  })

  it('acts once in a session of one act', () => {
    const events = scheduleSession({
      startsAt: 5,
      endsAt: 10,
      acts: 1,
      chats: 0,
      random: constantRandom(),
    })
    expect(events).toEqual([{ at: 5, kind: 'act' }])
  })
})
