import { useCatalog } from '../../features/catalog/useCatalog'
import { placeStation } from '../../features/station/stationDrift'
import { useStation } from '../../features/station/useStation'
import { useNowMs } from '../../hooks/useNowMs'
import { courseText } from './courseText'

const COURSE_TICK_MS = 10_000

/** `null` while the player's station is parked. */
export function useOwnCourseText(): string | null {
  const { playerStation, drift } = useStation()
  const { resources } = useCatalog()
  const nowMs = useNowMs(playerStation?.course != null, COURSE_TICK_MS)
  const supply = drift?.consumes.map(({ resourceKey }) => resources.name(resourceKey)).join(', ')
  return playerStation && courseText(placeStation(playerStation, nowMs), nowMs, supply)
}
