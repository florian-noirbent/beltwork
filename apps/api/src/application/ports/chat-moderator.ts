/** `unavailable`: the text could not be checked. */
export type ChatVerdict = 'allowed' | 'refused' | 'unavailable'

export interface ChatModerator {
  /** Never rejects: a check that fails answers `unavailable`. */
  review(text: string): Promise<ChatVerdict>
}
