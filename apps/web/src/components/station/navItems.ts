import { t } from '@lingui/core/macro'
import { CONTRACTS_PATH } from '../../features/contracts/contractLinks'
import type { UiIconName } from '../icons/UiIcon'

/** The pages of the menu, from top to bottom. */
export const navItems: ReadonlyArray<{
  to: string
  label: string
  icon: UiIconName
  end?: boolean
}> = [
  { to: '/station', label: t`Station`, icon: 'station', end: true },
  { to: '/journal', label: t`Journal`, icon: 'journal' },
  { to: '/map', label: t`Map`, icon: 'map' },
  { to: '/market', label: t`Market`, icon: 'market' },
  { to: CONTRACTS_PATH, label: t`Contracts`, icon: 'contracts' },
  { to: '/leaderboard', label: t`Leaderboard`, icon: 'leaderboard' },
]

/** The store and the account stand under the entries of the menu. */
function menuPosition(page: string): number {
  const position = navItems.findIndex(({ to }) => to === `/${page}`)
  return position === -1 ? navItems.length : position
}

/** Whether the next page stands above the previous one in the menu, and comes from there. */
export function comesFromAbove(previousPage: string, nextPage: string): boolean {
  return menuPosition(nextPage) < menuPosition(previousPage)
}
