import { describe, expect, it } from 'vitest'
import { decodeLiveUpdate, encodeLiveUpdate, type LiveUpdate } from './live-update-channel.js'

describe('live update payloads', () => {
  it.each<LiveUpdate>([
    { kind: 'journal', playerId: '5f0c3f35-6a39-4d1e-9a51-7e4c9a0e0f11' },
    { kind: 'hub_prices', hubId: 'vesta_yard' },
    { kind: 'chat' },
  ])('decodes what it encodes: %o', (update) => {
    expect(decodeLiveUpdate(encodeLiveUpdate(update))).toEqual(update)
  })

  it('writes snake_case JSON', () => {
    expect(encodeLiveUpdate({ kind: 'hub_prices', hubId: 'vesta_yard' })).toBe(
      '{"kind":"hub_prices","hub_id":"vesta_yard"}',
    )
  })

  it.each([
    undefined,
    '',
    'not json',
    '{"kind":"journal"}',
    '{"kind":"journal","player_id":""}',
    '{"kind":"journal","player_id":"p","extra":1}',
    '{"kind":"chat","body":"hello"}',
    '{"kind":"station","station_id":"s"}',
  ])('refuses the payload %o', (payload) => {
    expect(decodeLiveUpdate(payload)).toBeNull()
  })
})
