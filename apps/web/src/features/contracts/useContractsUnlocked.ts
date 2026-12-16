import { useEffect, useState } from 'react'
import { tradeDockLevelOf } from '../station/tradeDock'
import { useStation } from '../station/useStation'
import { fetchContractsGateLevel } from './api'
import { contractsUnlocked } from './contractStatus'

/**
 * Whether the shell shows the navigation entry of the contracts page: the station's Trade Dock has
 * reached the level from which contracts open (decision D30), as `GET /v1/contracts` reports it.
 * Contracts are late game, so a station below the gate sees no entry (ADR-0011, section 12).
 *
 * The level of the gate is game config, so it is loaded once, and only once the station has a
 * built Trade Dock (a gate is at least level 1). The station's level comes from its snapshot, so
 * the entry appears as soon as an upgrade to the gate is done. While the level is unknown, or
 * when its load failed, the entry is hidden; a later mount of the shell tries again.
 *
 * @returns `true` when the entry is shown.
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
