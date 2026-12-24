import type { BotProfileConfig, GameCatalog } from '@beltwork/game-config'
import type { AskModel } from '../play/askModel.js'
import type { BotCharacter, Random01 } from '../ports.js'
import {
  characterAnswerSchema,
  characterPrompt,
  characterSystemPrompt,
} from '../prompts/characterPrompt.js'
import { readJsonObject } from '../strategy/json.js'
import { providerJsonSchema } from '../strategy/schema.js'

const CHARACTER_ATTEMPTS = 2

/**
 * The traits keep the characters apart: left alone, a model writes the same few people again and
 * again.
 */
export async function createCharacter(input: {
  readonly ask: AskModel
  readonly catalog: GameCatalog
  readonly profile: BotProfileConfig
  readonly displayName: string
  readonly random: Random01
}): Promise<BotCharacter | null> {
  const { ask, catalog, profile, displayName, random } = input
  const { characters } = catalog.config.bots
  const traits = characters.traits.map(({ name, values }) => ({
    name,
    value: values[Math.min(values.length - 1, Math.floor(random() * values.length))] ?? '',
  }))
  const answer = await ask({
    purpose: 'character',
    system: characterSystemPrompt(catalog),
    prompt: characterPrompt({ profile, displayName, traits }),
    schema: providerJsonSchema(characterAnswerSchema),
    memory: '',
    attempts: CHARACTER_ATTEMPTS,
    parse: (text) => parseCharacter(text, characters),
    memoryAfter: () => '',
  })
  return answer?.parsed ?? null
}

export function parseCharacter(
  text: string,
  limits: { readonly personality_max_chars: number; readonly backstory_max_chars: number },
): BotCharacter | null {
  const value = readJsonObject(text)
  const read = (part: unknown, maxChars: number) =>
    typeof part === 'string' ? part.replace(/\s+/g, ' ').trim().slice(0, maxChars) : ''
  const personality = read(value?.personality, limits.personality_max_chars)
  const backstory = read(value?.backstory, limits.backstory_max_chars)
  return personality === '' || backstory === '' ? null : { personality, backstory }
}
