import { createContext } from 'react'
import type { useStationState } from '../../hooks/useStationState'

export type StationContextValue = ReturnType<typeof useStationState>

export const StationContext = createContext<StationContextValue | null>(null)
