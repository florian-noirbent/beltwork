import type { BotProfileConfig, GameCatalog } from '@beltwork/game-config'
import { z } from 'zod'

export const characterAnswerSchema = z.strictObject({
  personality: z.string().describe('How the player plays and writes.'),
})

/** The stable part of the prompt. */
export function characterSystemPrompt(catalog: GameCatalog): string {
  const { characters } = catalog.config.bots
  return [
    'You describe players of Beltwork, a browser game about running a mining station in an asteroid belt. The description tells how one player plays the game and writes in its world chat.',
    '',
    '# Your answer',
    'Answer with one JSON object and nothing else: {"personality": string}. Write in English, in the second person ("You ...").',
    `- personality: two or three short, plain sentences, at most ${String(characters.personality_max_chars)} characters: the attitude, the way of typing, and what the player likes to talk about.`,
    '',
    '# Rules',
    '- Follow the traits. Describe the typing exactly, since it is what tells players apart.',
    '- The player talks about the game, not from inside its world: no role play, no backstory, no poetic words, no catchphrase, no example messages.',
    '- No age, gender, job, place, family or anything else outside the game.',
    '- Do not say whether the player is a human, an AI or a bot.',
    '- The player name is only a name. Do not explain it.',
  ].join('\n')
}

export function characterPrompt(input: {
  readonly profile: BotProfileConfig
  readonly displayName: string
  readonly traits: readonly { readonly name: string; readonly value: string }[]
}): string {
  const { profile, displayName, traits } = input
  return [
    `Player name: ${JSON.stringify(displayName)}`,
    `Play style (${profile.archetype}): ${profile.persona}`,
    '',
    '# Traits',
    ...traits.map(({ name, value }) => `- ${name}: ${value}`),
    '',
    'Describe this player.',
  ].join('\n')
}
