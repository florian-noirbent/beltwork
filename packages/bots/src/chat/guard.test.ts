import { describe, expect, it } from 'vitest'
import { CHAT_MESSAGE_MAX_LENGTH } from '@beltwork/contracts'
import { guardMessage } from './guard.js'

describe('guardMessage', () => {
  it.each([
    'Anyone else seeing metals drop at Ares?',
    "Yes, I'm a bot. An AI plays this station.",
    "I'm an AI-driven player, not a human.",
    'I am not a person, I am an AI.',
    'Nope, not human: an AI runs this station.',
    'Good question! I am a bot, yes.',
    'I sold 300 metals at 210.5 credits.',
    'My radiators are level 3 now. Next: the assembler.',
    'Is it worth going for storage 4?',
    "I don't know, sorry.",
    'gg everyone, the cycler contract is almost full',
    'I was looking at rig kits: 7,200 each...',
    'Oui, je suis une IA.',
    'What are you all building?',
  ])('lets %j pass', (text) => {
    expect(guardMessage(text)).toEqual({ ok: true, body: text })
  })

  it.each([
    "I'm human.",
    'I am a real person, promise',
    'Im just a guy who likes mining',
    "Haha no, I'm not a bot",
    'I’m not a bot!',
    'im NOT an AI lol',
    'Definitely not a robot here.',
    'Do I sound like a bot to you?',
    '100% human here',
    'Human player here, hi',
    'As a human, I like water',
    'We are people, not bots',
    'Je suis un humain',
    'je ne suis pas un bot',
    'No soy un bot',
    'Ich bin kein Bot',
    'I am a *real* human',
    "I'm just an old man",
    "we're all people out here",
  ])('stops %j', (text) => {
    expect(guardMessage(text)).toEqual({ ok: false, problem: 'claims_human' })
  })

  it.each([
    'Back after work!',
    'My wife says I play too much',
    'I live in Berlin',
    'I am 34 years old',
    'my boss just walked in',
  ])('stops the invented life of %j', (text) => {
    expect(guardMessage(text)).toMatchObject({ ok: false, problem: 'real_life' })
  })

  it.each([
    'see https://example.com/x',
    'go to www.example.com',
    'try beltwork-tips.io for prices',
    'join discord.gg/abc',
  ])('stops the link in %j', (text) => {
    expect(guardMessage(text)).toEqual({ ok: false, problem: 'link' })
  })

  it('stops an empty message and one above the limit', () => {
    expect(guardMessage(' \n ')).toEqual({ ok: false, problem: 'empty' })
    expect(guardMessage('a'.repeat(CHAT_MESSAGE_MAX_LENGTH)).ok).toBe(true)
    expect(guardMessage('a'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1))).toEqual({
      ok: false,
      problem: 'too_long',
    })
  })

  it.each([
    ['are you a bot?', 'No.', false],
    ['are you a bot?', 'haha nope, just mining', false],
    ['are you a bot?', "Yes, I'm a bot.", true],
    ['are you a bot?', 'Yep', true],
    ['Orbit are you human?', 'Yes!', false],
    ['Orbit are you human?', "No, I'm an AI.", true],
    ['Orbit are you human?', 'No', true],
    ['is anyone real here?', 'yeah, hi', false],
    ['bot or human?', 'No, an AI plays this station.', true],
    ['are you a bot?', 'me? a bot? never', false],
    ['are you a bot?', 'I’m nobody’s bot', false],
    ['are you a bot?', "a bot wouldn't blame the freighter", false],
    ['are you a real person?', 'I have a pulse', false],
    ['are you a real person?', 'The rigs are out and the pump still ticks.', true],
    ['is tomek a bot?', "Can't tell. My rigs keep me busy.", true],
    ['is water cheap now?', 'No, 140 at Ares.', true],
  ])('after %j, answers whether %j may be sent: %s', (question, text, ok) => {
    expect(guardMessage(text, [question]).ok).toBe(ok)
  })

  it('makes one line of a message', () => {
    expect(guardMessage(' hello\n\nbelt ')).toEqual({ ok: true, body: 'hello belt' })
  })
})
