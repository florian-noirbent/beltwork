/** Tells the bot that it only heard this. */
export const CHAT_NOTE_PREFIX = '[chat] '

/** When a note does not fit, the oldest notes leave first. The plan of the strategy never does. */
export function withChatNote(memory: string, note: string, maxChars: number): string {
  const line = `${CHAT_NOTE_PREFIX}${note.replace(/\s+/g, ' ').trim()}`
  const lines = memory === '' ? [] : memory.split('\n')
  while ([...lines, line].join('\n').length > maxChars) {
    const oldest = lines.findIndex((entry) => entry.startsWith(CHAT_NOTE_PREFIX))
    if (oldest === -1) {
      return memory
    }
    lines.splice(oldest, 1)
  }
  return [...lines, line].join('\n')
}
