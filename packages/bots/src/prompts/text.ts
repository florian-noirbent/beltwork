/** `2026-03-11 18:00 UTC` */
export function utcMinute(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** `2h05` */
export function hoursAndMinutes(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  return `${String(Math.floor(minutes / 60))}h${String(minutes % 60).padStart(2, '0')}`
}

/** `120 metals, 40 water`, or `none`. */
export function unitList(units: Iterable<readonly [string, number]>): string {
  const parts = [...units]
    .filter(([, amount]) => amount > 0)
    .map(([resource, amount]) => `${String(Math.floor(amount))} ${resource}`)
  return parts.length === 0 ? 'none' : parts.join(', ')
}

/**
 * Text that a player or an earlier call wrote. Its angle brackets are escaped, so it cannot close
 * the block.
 */
export function dataBlock(name: string, content: string): string {
  const safe = content.replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return `<${name}>\n${safe === '' ? '(empty)' : safe}\n</${name}>`
}
