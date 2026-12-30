import type { Objective } from '@beltwork/contracts'
import { useContext } from 'react'
import { StationGuideContext, type StationGuideContextValue } from './stationGuideContext'

export function useStationGuide(): StationGuideContextValue {
  const context = useContext(StationGuideContext)
  if (context === null) {
    throw new Error('useStationGuide must be used within StationGuideProvider')
  }
  return context
}

/** What the guide asks for now. `null` when it has nothing left to ask, and outside the shell. */
export function useNextGoal(): Objective | null {
  return useContext(StationGuideContext)?.guide?.next ?? null
}
