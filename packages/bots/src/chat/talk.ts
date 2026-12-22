import type { BotProfileConfig, GameCatalog } from '@beltwork/game-config'
import type { GameView } from '../game/view.js'
import type { AskModel } from '../play/askModel.js'
import type { Actions } from '../play/actions.js'
import { chatAnswerSchema, chatPrompt, chatSystemPrompt } from '../prompts/chatPrompt.js'
import { readJsonObject } from '../strategy/json.js'
import { withChatNote } from '../strategy/memory.js'
import { providerJsonSchema } from '../strategy/schema.js'
import type { ChatClient, ChatMessage } from './client.js'
import { guardMessage } from './guard.js'

/** What one look at the chat changes in the state of the bot. */
export interface ChatOutcome {
  readonly memory: string
  readonly lastChatMessageId: number | null
  /** `false` when the server has no chat: the bot does not look again in this session. */
  readonly available: boolean
}

/** What one look at the chat reads. */
export interface TalkInput {
  readonly chat: ChatClient
  readonly ask: AskModel
  readonly actions: Actions
  readonly catalog: GameCatalog
  readonly profile: BotProfileConfig
  readonly displayName: string
  readonly memory: string
  readonly lastChatMessageId: number | null
  /** Reads the station, or answers `null` when it cannot. */
  readonly look: () => Promise<GameView | null>
}

/** The validated answer of the chat model. */
interface ChatAnswer {
  readonly message: string | null
  readonly memory_note: string | null
}

/**
 * One look of a bot at the world chat: it reads the latest messages, asks the chat model, sends the
 * message that passes the guard and keeps the note. It does not ask the model when nobody wrote
 * since its own last message, so that a bot never talks to itself.
 */
export async function talk(input: TalkInput): Promise<ChatOutcome> {
  const { chat, ask, actions, catalog, profile, displayName, memory, lastChatMessageId } = input
  const { ai } = catalog.config.bots
  const unchanged: ChatOutcome = { memory, lastChatMessageId, available: true }
  const reading = { kind: 'read_chat', reason: 'looks at the chat', detail: {} }

  let page
  try {
    page = await chat.latest(ai.chat_messages)
  } catch (error) {
    await actions.failed(reading, error)
    return unchanged
  }
  if (page.kind === 'unavailable') {
    await actions.skipped('no_chat', 'not_found', {
      ...reading,
      reason: 'this server has no chat',
    })
    return { ...unchanged, available: false }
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
      view,
      messages,
      lastReadId: lastChatMessageId,
      memory,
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
  // A question can wait through several looks, so all since its own last message count.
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

/** Sends the message of the model when it has one and the guard lets it pass. */
async function send(
  { chat, actions }: TalkInput,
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
  const guarded = guardMessage(message, answered)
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
      reply.kind === 'ok' ? null : reply.kind === 'refused' ? reply.code : 'not_found',
    )
  } catch (error) {
    await actions.failed(note, error)
  }
}

/**
 * Reads the answer of the chat model, or `null` when it holds no JSON object or neither field. A
 * field of the wrong type counts as `null`.
 */
export function parseChatAnswer(text: string): ChatAnswer | null {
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
