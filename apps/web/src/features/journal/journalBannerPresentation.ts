import { t } from '@lingui/core/macro'
import type { UiIconName } from '../../components/icons/UiIcon'
import type { JournalImportance } from '@beltwork/contracts'

export function journalBannerTheme(importance: JournalImportance): {
  badge: string
  card: string
} {
  if (importance === 'important') {
    return {
      badge: 'border-sky-300/35 bg-sky-400/12 text-sky-100',
      card: 'border-sky-300/18 bg-[linear-gradient(160deg,rgba(8,19,36,0.98),rgba(10,24,45,0.94))]',
    }
  }

  if (importance === 'warning') {
    return {
      badge: 'border-amber-300/35 bg-amber-400/12 text-amber-100',
      card: 'border-amber-300/18 bg-[linear-gradient(160deg,rgba(33,19,7,0.98),rgba(44,27,10,0.94))]',
    }
  }

  return {
    badge: 'border-slate-200/25 bg-slate-200/10 text-slate-100',
    card: 'border-slate-300/18 bg-[linear-gradient(160deg,rgba(11,18,28,0.98),rgba(17,26,38,0.94))]',
  }
}

export function journalBannerTagline(importance: JournalImportance): string {
  return importance === 'warning' ? t`Needs attention` : t`Completion registered`
}

/** By the start of the event type. The first that matches counts. */
const bannerIcons: ReadonlyArray<readonly [prefix: string, icon: UiIconName]> = [
  ['station.building.', 'station'],
  ['station.mining.', 'map'],
  ['station.trade.', 'market'],
  ['station.contract.', 'contracts'],
  ['station.help.', 'station'],
  ['station.factory.', 'bolt'],
  ['station.constraint.slowdown', 'heat'],
  ['station.constraint.', 'storage'],
  ['station.inventory.', 'storage'],
  ['station.vip.', 'store'],
  ['shop.', 'store'],
]

export function journalBannerIcon(eventType: string): UiIconName {
  return bannerIcons.find(([prefix]) => eventType.startsWith(prefix))?.[1] ?? 'journal'
}
