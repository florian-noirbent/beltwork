import { CHAT_MESSAGE_MAX_LENGTH } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { decodeLiveUpdate, encodeLiveUpdate, type LiveUpdate } from './live-update-channel.js'

const chatUpdate = {
  kind: 'chat',
  authorId: '5f0c3f35-6a39-4d1e-9a51-7e4c9a0e0f11',
  message: { id: 8, author_name: 'Ada', body: 'hello', sent_at: '2026-03-11T18:00:00.000Z' },
  previousId: 7,
} as const satisfies LiveUpdate

describe('live update payloads', () => {
  it.each<LiveUpdate>([
    { kind: 'journal', playerId: '5f0c3f35-6a39-4d1e-9a51-7e4c9a0e0f11' },
    chatUpdate,
    { ...chatUpdate, previousId: null },
    { kind: 'chat_removed' },
  ])('decodes what it encodes: %o', (update) => {
    expect(decodeLiveUpdate(encodeLiveUpdate(update))).toEqual(update)
  })

  it('writes snake_case JSON', () => {
    expect(encodeLiveUpdate({ kind: 'journal', playerId: 'p1' })).toBe(
      '{"kind":"journal","player_id":"p1"}',
    )
  })

  it('fits the longest chat message in the 8000 bytes of a notification', () => {
    // Three bytes per character is the most UTF-8 needs, and an escaped quote takes two.
    for (const character of ['\u6c34', '"']) {
      const payload = encodeLiveUpdate({
        ...chatUpdate,
        message: {
          ...chatUpdate.message,
          author_name: character.repeat(100),
          body: character.repeat(CHAT_MESSAGE_MAX_LENGTH),
        },
      })
      expect(Buffer.byteLength(payload)).toBeLessThan(2_000)
    }
  })

  it.each([
    undefined,
    '',
    'not json',
    '{"kind":"journal"}',
    '{"kind":"journal","player_id":""}',
    '{"kind":"journal","player_id":"p","extra":1}',
    '{"kind":"chat"}',
    JSON.stringify({ kind: 'chat', author_id: 'p', message: { id: 8 }, previous_id: 7 }),
    '{"kind":"station","station_id":"s"}',
  ])('refuses the payload %o', (payload) => {
    expect(decodeLiveUpdate(payload)).toBeNull()
  })
})
