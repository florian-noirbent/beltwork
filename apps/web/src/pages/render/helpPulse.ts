/** Calm: a call for help can wait, and it may show for hours. */
const HELP_PULSE_MS = 4000

/**
 * The strength, from 0 to 1, of the green light that speaks of help crates, on the station and on the
 * map. Full where the clock stands at 0 under reduced motion.
 */
export function helpPulse(timeMs: number): number {
  return 0.5 + 0.5 * Math.cos((timeMs / HELP_PULSE_MS) * Math.PI * 2)
}
