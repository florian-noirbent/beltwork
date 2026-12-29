/** So that a player's text cannot pass for another line of an email. */
export function oneLine(text: string | undefined): string {
  return text === undefined ? '-' : text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
}
