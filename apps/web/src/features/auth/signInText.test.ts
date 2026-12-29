import { describe, expect, it } from 'vitest'
import { buildAuthSession } from '../../test/fixtures/authSession'
import { signInText } from './signInText'

describe('signInText', () => {
  it.each([
    [{ hasPassword: true, appleLinked: true }, 'Sign in with ada@example.com'],
    [{ googleLinked: true, appleLinked: true }, 'Sign in with Google'],
    [{ appleLinked: true }, 'Sign in with Apple on an iPhone or iPad.'],
  ])('names a way in that the player has: %j', (profile, text) => {
    const session = buildAuthSession({ email: 'ada@example.com', ...profile })
    expect(signInText(session.profile)).toContain(text)
  })
})
