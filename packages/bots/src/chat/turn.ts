import type { ChatMessage } from '@beltwork/contracts'
import type { GameCatalog } from '@beltwork/game-config'
import type { Random01 } from '../ports.js'

/** What a bot does with one look at the chat, unless a player waits for an answer. */
export type ChatTurn =
  { readonly kind: 'react' } | { readonly kind: 'ask' | 'tell'; readonly topic: string }

/**
 * Drawn here, since a model left alone always writes the same kind of message about the same thing.
 * A message that is no longer fresh gets no reaction: the bot starts something new instead.
 */
export function drawChatTurn(input: {
  /** Oldest first. */
  readonly messages: readonly ChatMessage[]
  readonly at: number
  readonly chat: GameCatalog['config']['bots']['chat']
  readonly random: Random01
}): ChatTurn {
  const { messages, at, chat, random } = input
  const last = messages.filter((message) => !message.is_own).at(-1)
  const isFresh = last !== undefined && at - Date.parse(last.sent_at) < chat.fresh_minutes * 60_000
  if (isFresh && random() * 1000 < chat.react_permille) {
    return { kind: 'react' }
  }
  const kind = random() * 1000 < chat.ask_permille ? 'ask' : 'tell'
  const topic =
    chat.topics[Math.min(chat.topics.length - 1, Math.floor(random() * chat.topics.length))]
  return { kind, topic: topic ?? '' }
}
