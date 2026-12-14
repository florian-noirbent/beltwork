import type { ReactNode } from 'react'
import { useStationState } from '../../hooks/useStationState'
import { StationContext } from './stationContext'

type StationProviderProps = {
  children: ReactNode
}

export function StationProvider({ children }: StationProviderProps) {
  const stationState = useStationState()
  return <StationContext.Provider value={stationState}>{children}</StationContext.Provider>
}
