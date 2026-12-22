import { describe, expect, it } from 'vitest'
import {
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_PAGE_MAX_SIZE,
  chatMessageBodySchema,
  chatMessagesQuerySchema,
} from './chat.js'

describe('chatMessageBodySchema', () => {
  it('trims, puts the text on one line and drops direction controls', () => {
    expect(chatMessageBodySchema.parse('  Anyone\r\n selling\t\twater?\u0000 ')).toBe(
      'Anyone selling water?',
    )
    expect(chatMessageBodySchema.parse('a\u202eb\u2066c')).toBe('abc')
  })

  it('keeps letters of any script and joined emoji', () => {
    for (const text of ['Ça marche', '氷を売ります', 'שלום', '👩‍🚀']) {
      expect(chatMessageBodySchema.parse(text)).toBe(text)
    }
  })

  it('refuses a message with no visible text, and one that is too long once normalized', () => {
    for (const text of ['', ' \n ', '\u200b', '\u202e']) {
      expect(chatMessageBodySchema.safeParse(text).success, JSON.stringify(text)).toBe(false)
    }
    const longest = 'x'.repeat(CHAT_MESSAGE_MAX_LENGTH)
    expect(chatMessageBodySchema.parse(`  ${longest}  `)).toBe(longest)
    expect(chatMessageBodySchema.safeParse(`${longest}x`).success).toBe(false)
  })
})

describe('chatMessagesQuerySchema', () => {
  it('reads the ids and the limit as numbers', () => {
    expect(chatMessagesQuerySchema.parse({})).toEqual({})
    expect(chatMessagesQuerySchema.parse({ after: '12', limit: '5' })).toEqual({
      after: 12,
      limit: 5,
    })
  })

  it('refuses before with after, and values that are not positive integers in range', () => {
    for (const query of [
      { before: '3', after: '1' },
      { after: '0' },
      { after: '-1' },
      { after: '1.5' },
      { after: 'abc' },
      { after: ['1', '2'] },
      { before: '9'.repeat(16) },
      { limit: '0' },
      { limit: String(CHAT_PAGE_MAX_SIZE + 1) },
    ]) {
      expect(chatMessagesQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false)
    }
  })
})
