const creditsFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

/** `12,345 cr` */
export function formatCredits(credits: number): string {
  return `${creditsFormat.format(credits)} cr`
}
