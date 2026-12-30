import type { JournalBannerNotification } from '../../types/app'

/** More at once would cover the page. The others are counted. */
const MAX_BANNERS = 2

type Banners = {
  notifications: readonly JournalBannerNotification[]
  shown: readonly JournalBannerNotification[]
  /** The ones that had no room. They never show: a banner that came back would be read out twice. */
  hiddenIds: ReadonlySet<string>
  hiddenCount: number
}

export const firstBanners: Banners = {
  notifications: [],
  shown: [],
  hiddenIds: new Set(),
  hiddenCount: 0,
}

/** Which notifications show now: warnings first, then the newest. */
export function nextBanners(
  previous: Banners,
  notifications: readonly JournalBannerNotification[],
): Banners {
  const candidates = notifications.filter(({ id }) => !previous.hiddenIds.has(id))
  const isWarning = ({ importance }: JournalBannerNotification) => importance === 'warning'
  const shown = [
    ...candidates.filter(isWarning),
    ...candidates.filter((notification) => !isWarning(notification)),
  ].slice(0, MAX_BANNERS)
  const hidden = notifications.filter((notification) => !shown.includes(notification))
  return {
    notifications,
    shown,
    hiddenIds: new Set(hidden.map(({ id }) => id)),
    hiddenCount: hidden.length,
  }
}
