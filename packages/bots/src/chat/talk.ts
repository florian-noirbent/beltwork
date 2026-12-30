import type { ChatMessage } from '@beltwork/contracts'
import type { BotProfileConfig, GameCatalog } from '@beltwork/game-config'
import type { GameView } from '../game/view.js'
import type { AskModel } from '../play/askModel.js'
import type { Actions } from '../play/actions.js'
import type { BotCharacter, Random01 } from '../ports.js'
import { chatAnswerSchema, chatPrompt, chatSystemPrompt } from '../prompts/chatPrompt.js'
import { readJsonObject } from '../strategy/json.js'
import { withChatNote } from '../strategy/memory.js'
import { providerJsonSchema } from '../strategy/schema.js'
import type { ChatClient } from './client.js'
import { guardMessage } from './guard.js'
import { drawChatTurn } from './turn.js'

/** What changes in the state of the bot. */
interface ChatOutcome {
  readonly memory: string
  readonly lastChatMessageId: number | null
}

interface TalkInput {
  readonly chat: ChatClient
  readonly ask: AskModel
  readonly actions: Actions
  readonly catalog: GameCatalog
  readonly profile: BotProfileConfig
  readonly displayName: string
  readonly character: BotCharacter | null
  readonly memory: string
  readonly lastChatMessageId: number | null
  readonly look: () => Promise<GameView | null>
  readonly random: Random01
}

interface ChatAnswer {
  readonly message: string | null
  readonly memory_note: string | null
}

/**
 * One look at the world chat. The model is not asked when nobody wrote since the bot's own last
 * message, so that a bot never talks to itself.
 */
export async function talk(input: TalkInput): Promise<ChatOutcome> {
  const {
    chat,
    ask,
    actions,
    catalog,
    profile,
    displayName,
    character,
    memory,
    lastChatMessageId,
  } = input
  const { ai, chat: chatRules } = catalog.config.bots
  const unchanged: ChatOutcome = { memory, lastChatMessageId }
  const reading = { kind: 'read_chat', reason: 'looks at the chat', detail: {} }

  let page
  try {
    page = await chat.latest(ai.chat_messages)
  } catch (error) {
    await actions.failed(reading, error)
    return unchanged
  }
  if (page.kind === 'refused') {
    await actions.record(reading, 'refused', page.code)
    return unchanged
  }
  const messages = page.value
  const lastRead = lastIdOf(messages, lastChatMessageId)
  const read = { ...unchanged, lastChatMessageId: lastRead }
  if (messages.at(-1)?.is_own === true) {
    await actions.record(
      { kind: 'chat', reason: 'nobody wrote since its own message', detail: {} },
      'skipped',
      'own_message_last',
    )
    return read
  }

  const view = await input.look()
  if (view === null) {
    return unchanged
  }
  const answer = await ask({
    purpose: 'chat',
    system: chatSystemPrompt(catalog),
    prompt: chatPrompt({
      profile,
      displayName,
      character,
      view,
      messages,
      lastReadId: lastChatMessageId,
      memory,
      turn: drawChatTurn({ messages, at: view.at, chat: chatRules, random: input.random }),
    }),
    schema: providerJsonSchema(chatAnswerSchema),
    memory,
    parse: parseChatAnswer,
    memoryAfter: ({ memory_note: note }) =>
      note === null ? memory : withChatNote(memory, note, ai.memory_max_chars),
  })
  if (answer === null) {
    return read
  }
  // A question can wait through several looks.
  const answered = messages
    .slice(messages.map(({ is_own }) => is_own).lastIndexOf(true) + 1)
    .map(({ body }) => body)
  await send(input, answer.parsed.message, answered)
  return { ...read, memory: answer.memory }
}

function lastIdOf(messages: readonly ChatMessage[], before: number | null): number | null {
  const last = messages.at(-1)?.id ?? null
  return last === null || (before !== null && before > last) ? before : last
}

async function send(
  { chat, actions, catalog }: TalkInput,
  message: string | null,
  answered: readonly string[],
): Promise<void> {
  if (message === null || message.trim() === '') {
    await actions.record(
      { kind: 'chat', reason: 'the model stays silent', detail: {} },
      'skipped',
      'silent',
    )
    return
  }
  const guarded = guardMessage(message, answered, catalog.config.bots.chat.message_max_chars)
  if (!guarded.ok) {
    await actions.record(
      { kind: 'chat', reason: 'the guard stopped the message', detail: { message } },
      'skipped',
      guarded.problem,
    )
    return
  }
  const note = { kind: 'chat', reason: 'the chat model wrote it', detail: { body: guarded.body } }
  try {
    const reply = await chat.send(guarded.body)
    await actions.record(
      note,
      reply.kind === 'ok' ? 'ok' : 'refused',
      reply.kind === 'ok' ? null : reply.code,
    )
  } catch (error) {
    await actions.failed(note, error)
  }
}

/** A field of the wrong type counts as `null`. */
function parseChatAnswer(text: string): ChatAnswer | null {
  const value = readJsonObject(text)
  if (value === null || !('message' in value || 'memory_note' in value)) {
    return null
  }
  const { message, memory_note: note } = value
  return {
    message: typeof message === 'string' ? message : null,
    memory_note: typeof note === 'string' && note.trim() !== '' ? note : null,
  }
}
