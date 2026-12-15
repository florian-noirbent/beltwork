import type { JournalImportance } from '@beltwork/contracts'

export function journalBannerTheme(importance: JournalImportance): {
  accent: string
  badge: string
  card: string
} {
  if (importance === 'important') {
    return {
      accent: 'bg-sky-400 shadow-[0_0_22px_rgba(56,189,248,0.32)]',
      badge: 'border-sky-300/35 bg-sky-400/12 text-sky-100',
      card: 'border-sky-300/18 bg-[linear-gradient(160deg,rgba(8,19,36,0.98),rgba(10,24,45,0.94))]',
    }
  }

  if (importance === 'warning') {
    return {
      accent: 'bg-amber-400 shadow-[0_0_22px_rgba(251,191,36,0.32)]',
      badge: 'border-amber-300/35 bg-amber-400/12 text-amber-100',
      card: 'border-amber-300/18 bg-[linear-gradient(160deg,rgba(33,19,7,0.98),rgba(44,27,10,0.94))]',
    }
  }

  return {
    accent: 'bg-slate-200 shadow-[0_0_18px_rgba(226,232,240,0.22)]',
    badge: 'border-slate-200/25 bg-slate-200/10 text-slate-100',
    card: 'border-slate-300/18 bg-[linear-gradient(160deg,rgba(11,18,28,0.98),rgba(17,26,38,0.94))]',
  }
}

/**
 * The short line beside a banner's badge. A `warning` entry, such as a factory job that became
 * blocked, is not a completion, so its banner asks for attention instead.
 *
 * @param importance Importance of the journal entry the banner shows.
 * @returns `Needs attention` for a warning, `Completion registered` for any other entry.
 */
export function journalBannerTagline(importance: JournalImportance): string {
  return importance === 'warning' ? 'Needs attention' : 'Completion registered'
}
