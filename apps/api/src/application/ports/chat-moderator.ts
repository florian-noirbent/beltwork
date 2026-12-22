/**
 * What the check of a chat message found: it may be posted, it does not belong in the chat, or it
 * could not be checked.
 */
export type ChatVerdict = 'allowed' | 'refused' | 'unavailable'

/** Checks the text of a message before it is posted to the world chat. */
export interface ChatModerator {
  /**
   * Checks one message. It never rejects: a check that fails answers `unavailable`.
   *
   * @param text The normalized text of the message.
   * @returns The verdict.
   */
  review(text: string): Promise<ChatVerdict>
}
