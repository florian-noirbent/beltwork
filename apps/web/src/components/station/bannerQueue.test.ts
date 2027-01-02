import { describe, expect, it } from 'vitest'
import type { JournalBannerNotification } from '../../types/app'
import { firstBanners, nextBanners } from './bannerQueue'

const notification = (
  id: string,
  importance: JournalBannerNotification['importance'] = 'info',
): JournalBannerNotification => ({
  id,
  occurredAt: '2026-12-30T10:00:00.000Z',
  eventType: 'station.mining.rig.returned.v1',
  description: id,
  metadata: {},
  importance,
  expiresAt: 0,
})
const [a, b, c] = ['a', 'b', 'c'].map((id) => notification(id))
const idsOf = ({ shown }: ReturnType<typeof nextBanners>) => shown.map(({ id }) => id)

describe('nextBanners', () => {
  it('keeps a warning in sight when newer entries come', () => {
    const warning = notification('w', 'warning')
    const banners = nextBanners(nextBanners(firstBanners, [warning]), [b, a, warning])

    expect(idsOf(banners)).toEqual(['w', 'b'])
    expect(banners.hiddenCount).toBe(1)
  })

  it('does not bring back a banner that had to make room', () => {
    const full = nextBanners(nextBanners(firstBanners, [b, a]), [c, b, a])
    expect(idsOf(full)).toEqual(['c', 'b'])

    const banners = nextBanners(full, [b, a])

    expect(idsOf(banners)).toEqual(['b'])
    expect(banners.hiddenCount).toBe(1)
  })
})
