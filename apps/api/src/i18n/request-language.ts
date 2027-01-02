import { preferredLanguage, type Language } from '@beltwork/contracts'
import type { FastifyRequest } from 'fastify'

/** The web app sends the language of its page, and a browser on its own the player's languages. */
export function requestLanguage(request: Pick<FastifyRequest, 'headers'>): Language {
  const tags = (request.headers['accept-language'] ?? '').split(',')
  return preferredLanguage(tags.map((tag) => tag.split(';')[0]?.trim() ?? ''))
}
