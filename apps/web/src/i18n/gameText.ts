import { i18n } from '@lingui/core'
import { gameTextId } from '@beltwork/contracts'

/**
 * A name or text of `gameconfig/` in the language of the page. The API sends them in English, and a
 * text this build does not know yet stays so.
 */
export function gameText(text: string): string {
  const id = gameTextId(text)
  return Object.hasOwn(i18n.messages, id) ? i18n._(id) : text
}
