import type { ChatMessage } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { AT, hoursLater } from '../test-support/fixtures.js'
import { seededRandom } from '../test-support/session.js'
import { drawChatTurn } from './turn.js'

const chat = {
  message_max_chars: 120,
  fresh_minutes: 45,
  react_permille: 400,
  ask_permille: 500,
  topics: ['water', 'prices'],
}

const said = (hoursAgo: number, is_own = false): ChatMessage => ({
  id: 1,
  author_id: null,
  author_name: 'Nova',
  body: 'hi',
  sent_at: hoursLater(-hoursAgo),
  is_own,
})

function draw(messages: readonly ChatMessage[]) {
  const random = seededRandom(1)
  return Array.from({ length: 1000 }, () => drawChatTurn({ messages, at: AT, chat, random }))
}

describe('drawChatTurn', () => {
  it('reacts, asks and tells in the shares of the config, about every topic', () => {
    const turns = draw([said(0.1)])
    const share = (kind: string) => turns.filter((turn) => turn.kind === kind).length / 1000
    expect(share('react')).toBeCloseTo(0.4, 1)
    expect(share('ask')).toBeCloseTo(0.3, 1)
    expect(share('tell')).toBeCloseTo(0.3, 1)
    const topics = turns.flatMap((turn) => (turn.kind === 'react' ? [] : [turn.topic]))
    expect(new Set(topics)).toEqual(new Set(chat.topics))
  })

  it.each([
    ['an empty chat', []],
    ['an old message', [said(1)]],
    ['only its own message', [said(0.1, true)]],
  ])('does not react to %s', (_, messages) => {
    expect(draw(messages).some(({ kind }) => kind === 'react')).toBe(false)
  })
})
