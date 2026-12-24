import { useEffect, useState } from 'react'
import { tradeDockLevelOf } from '../station/tradeDock'
import { useStation } from '../station/useStation'
import { fetchContractsGateLevel } from './api'
import { contractsUnlocked } from './contractStatus'

/**
 * Whether the shell shows the contracts page: a station below the gate sees no entry (ADR-0011,
 * section 12). The gate is game config, so it is loaded once, and only once the station has a built
 * Trade Dock. While the level is unknown the entry is hidden.
 */
export function useContractsUnlocked(): boolean {
  const { buildings } = useStation()
  const tradeDockLevel = tradeDockLevelOf(buildings)
  const needsGate = tradeDockLevel >= 1
  const [gateLevel, setGateLevel] = useState<number | null>(null)

  useEffect(() => {
    if (!needsGate || gateLevel !== null) {
      return
    }
    let isCancelled = false
    fetchContractsGateLevel().then(
      (level) => {
        if (!isCancelled) {
          setGateLevel(level)
        }
      },
      () => {
        // Hidden until a later mount of the shell loads the level.
      },
    )
    return () => {
      isCancelled = true
    }
  }, [needsGate, gateLevel])

  return gateLevel !== null && contractsUnlocked(tradeDockLevel, gateLevel)
}
