/** What a product gives: one line each, with an icon as its bullet. */
export const perkListClassName = 'm-0 grid list-none gap-1.5 p-0 text-sm text-slate-100'

export const perkClassName = 'flex items-center gap-2'

/** Between two lines that come one after the other. */
const REVEAL_STEP_MS = 130

/** When a list has shown all its lines, for what comes after it. */
export function perksRevealedAfterMs(startMs: number, lineCount: number): number {
  return startMs + lineCount * REVEAL_STEP_MS
}

/** How the line at `index` comes in, or `null` when the list is just there. */
export function perkRevealAt(startMs: number | null, index: number) {
  if (startMs === null) {
    return null
  }
  const delayMs = startMs + index * REVEAL_STEP_MS
  return { delayMs, className: 'animate-item-in', style: { animationDelay: `${delayMs}ms` } }
}
