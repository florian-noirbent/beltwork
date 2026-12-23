import type { BotProfileConfig, GameCatalog } from '@beltwork/game-config'
import { z } from 'zod'

/** What the model answers when it writes a character. */
export const characterAnswerSchema = z.strictObject({
  personality: z.string().describe('How the character is and how it talks.'),
  backstory: z.string().describe('Where it comes from and how it got its station.'),
})

/** The stable part of the character prompt: the task, its limits and the lore. */
export function characterSystemPrompt(catalog: GameCatalog): string {
  const { characters } = catalog.config.bots
  return [
    'You write characters for the game Beltwork. Each one runs a space station in the asteroid belt and talks with others in the world chat of the game.',
    '',
    '# Your answer',
    'Answer with one JSON object and nothing else: {"personality": string, "backstory": string}. Write in English, in the second person ("You ...").',
    `- personality: two or three sentences, at most ${String(characters.personality_max_chars)} characters: the temper, the way of talking in short chat messages, and one habit. The habit is something it does at its station, never a question or a phrase that it would repeat in the chat.`,
    `- backstory: three or four sentences, at most ${String(characters.backstory_max_chars)} characters: where the character comes from, what it did before, and why it runs a station now. Add one concrete detail that it could mention in passing.`,
    '',
    '# Rules',
    '- Stay inside the lore. Nothing of the real world of today: no real people, companies, countries, cities or dates.',
    '- No family, no age, no romance, no illness, no politics, no crime, no violence. The game is cozy.',
    '- Do not say whether the character is a human, an AI or a robot, and do not mention players, bots or a game.',
    '- Follow the traits. Prefer the plain and particular to the heroic: a small grudge, a favourite tool, a bad trade. No chosen ones, no lost loves, no dark secrets.',
    '- The player name is a call sign. Do not explain it.',
    '',
    '# Lore',
    characters.lore,
  ].join('\n')
}

/** The part of the character prompt that changes: the play style and the traits drawn. */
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
    'Write the character.',
  ].join('\n')
}
