import { chatMessageIdSchema, chatMessageSchema, type ChatMessage } from '@beltwork/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../db/client.js'

/**
 * The PostgreSQL channel of the live updates (ADR-0014). PostgreSQL delivers a notification only
 * when its transaction commits, so a rolled-back write is never announced.
 */
export const LIVE_UPDATE_CHANNEL = 'beltwork_live_updates'

/** `is_own` depends on who reads, and the notification carries the author once. */
export type SharedChatMessage = Omit<ChatMessage, 'is_own' | 'author_id'>

/**
 * What a notification announces. `journal` carries no game state: the browser reads the journal
 * through its route, which checks the session. A chat message is small, never changes and is the
 * same for every player, so its notification carries it. `chat_removed` says that messages are gone.
 */
export type LiveUpdate =
  | { readonly kind: 'journal'; readonly playerId: string }
  | {
      readonly kind: 'chat'
      readonly authorId: string
      readonly message: SharedChatMessage
      readonly previousId: number | null
    }
  | { readonly kind: 'chat_removed' }

/** Must stay below the 8000-byte limit of `NOTIFY`. */
const liveUpdatePayloadSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('journal'), player_id: z.string().min(1) }),
  z.strictObject({
    kind: z.literal('chat'),
    author_id: z.string().min(1),
    message: chatMessageSchema.omit({ is_own: true, author_id: true }),
    previous_id: chatMessageIdSchema.nullable(),
  }),
  z.strictObject({ kind: z.literal('chat_removed') }),
])

export function encodeLiveUpdate(update: LiveUpdate): string {
  switch (update.kind) {
    case 'journal':
      return JSON.stringify({ kind: update.kind, player_id: update.playerId })
    case 'chat':
      return JSON.stringify({
        kind: update.kind,
        author_id: update.authorId,
        message: update.message,
        previous_id: update.previousId,
      })
    case 'chat_removed':
      return JSON.stringify({ kind: update.kind })
  }
}

export function decodeLiveUpdate(payload: string | undefined): LiveUpdate | null {
  if (payload === undefined) {
    return null
  }
  let json: unknown
  try {
    json = JSON.parse(payload)
  } catch {
    return null
  }
  const parsed = liveUpdatePayloadSchema.safeParse(json)
  if (!parsed.success) {
    return null
  }
  switch (parsed.data.kind) {
    case 'journal':
      return { kind: 'journal', playerId: parsed.data.player_id }
    case 'chat':
      return {
        kind: 'chat',
        authorId: parsed.data.author_id,
        message: parsed.data.message,
        previousId: parsed.data.previous_id,
      }
    case 'chat_removed':
      return { kind: 'chat_removed' }
  }
}

/** In the caller's transaction: listeners receive it only when the transaction commits. */
export async function notifyLiveUpdate(tx: Tx, update: LiveUpdate): Promise<void> {
  await tx.execute(sql`select pg_notify(${LIVE_UPDATE_CHANNEL}, ${encodeLiveUpdate(update)})`)
}
