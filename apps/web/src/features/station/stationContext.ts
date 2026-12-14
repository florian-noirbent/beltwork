import { createContext } from 'react'
import type { useStationState } from '../../hooks/useStationState'

/**
 * Station state and actions shared by `StationProvider` and read with `useStation`.
 */
export type StationContextValue = ReturnType<typeof useStationState>

export const StationContext = createContext<StationContextValue | null>(null)
