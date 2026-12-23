/** Starts a line that a chat call added, so that the bot knows it is only what it heard. */
export const CHAT_NOTE_PREFIX = '[chat] '

/**
 * Adds a note of a chat call to the memory that the strategy calls write. When it does not fit, the
 * oldest notes leave first, and the plan of the strategy never does: a note that still does not fit
 * is dropped.
 *
 * @param memory The memory text.
 * @param note One line to remember. Line breaks become spaces.
 * @param maxChars The size of the memory.
 * @returns The new memory text.
 */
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
