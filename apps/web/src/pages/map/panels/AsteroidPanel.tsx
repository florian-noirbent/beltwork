import { useState } from 'react'
import type { ApiErrorCode } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../../api/errors'
import { MiningOperationCard } from '../../../components/mining/MiningOperationCard'
import {
  formatMiningRate,
  launchMiningRateUnitsPerMin,
} from '../../../components/mining/miningRate'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { scanAsteroid } from '../../../features/station/api'
import { useStation } from '../../../features/station/useStation'
import type { MapAsteroid, MapPanelContext } from '../../../types/app'
import { formatCoordinates } from './panelUtils'

/**
 * Shown when the API refuses a launch with `409 storage_full`: the station is over its storage
 * capacity (ADR-0007, section 8), which is also the case of a station without a storage building.
 */
const STORAGE_FULL_MESSAGE =
  'Storage is over capacity. Build or upgrade storage, or use up resources, before you launch a rig.'

/**
 * Shown when the API refuses a launch with `409 insufficient_power`: the station generates less
 * power than its docks and other buildings that are not factories would draw with the rig away
 * (ADR-0007, section 10), which is also the case of a station without a fusion reactor.
 */
const INSUFFICIENT_POWER_MESSAGE =
  'Not enough power to launch a rig. Build or upgrade the fusion reactor before you launch.'

/** The messages of the launch refusals whose cause the player can act on, by error code. */
const LAUNCH_REFUSAL_MESSAGES: Readonly<Partial<Record<ApiErrorCode, string>>> = {
  storage_full: STORAGE_FULL_MESSAGE,
  insufficient_power: INSUFFICIENT_POWER_MESSAGE,
}

type AsteroidPanelProps = {
  asteroid: MapAsteroid
  context: MapPanelContext
}

export function AsteroidPanel({ asteroid }: AsteroidPanelProps) {
  const isScanned = asteroid.isScanned
  const label = isScanned ? (asteroid.name ?? 'Unknown Asteroid') : 'Unknown Asteroid'
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const { resources } = useCatalog()
  const {
    activeMiningOperations,
    docksMiningRateUnitsPerMin,
    deployMiningRigToAsteroid,
    recallMiningOperationById,
    isStationActionPending,
    miningRigCapacity,
    refreshMapSnapshot,
    uiNowMs,
  } = useStation()
  const asteroidOperations = activeMiningOperations.filter(
    (operation) => operation.asteroidId === asteroid.id,
  )
  const hasAvailableRig = (activeMiningOperations?.length ?? 0) < (miningRigCapacity ?? 0)
  const launchRate = launchMiningRateUnitsPerMin(
    docksMiningRateUnitsPerMin,
    asteroid.yieldMultiplier,
  )

  async function handleScanAsteroid() {
    try {
      await scanAsteroid(asteroid.id)
      try {
        await refreshMapSnapshot()
      } catch {
        // Keep success message if scan worked even if refresh request fails.
      }
      setActionMessage(`Scan completed for target ${asteroid.id}.`)
    } catch {
      setActionMessage(`Scan failed for target ${asteroid.id}.`)
    }
  }

  async function handleDeployMiningRig() {
    try {
      await deployMiningRigToAsteroid(asteroid.id)
      setActionMessage(`Mining rig deployed toward target ${asteroid.id}.`)
    } catch (error) {
      const code = apiErrorCodeOf(error)
      setActionMessage(
        (code === null ? undefined : LAUNCH_REFUSAL_MESSAGES[code]) ??
          `Mining rig deployment failed for target ${asteroid.id}.`,
      )
    }
  }

  async function handleRecallOperation(operationId: string) {
    try {
      await recallMiningOperationById(operationId)
      setActionMessage(`Mining operation ${operationId.slice(0, 8)} recalled.`)
    } catch {
      setActionMessage(`Mining operation ${operationId.slice(0, 8)} recall failed.`)
    }
  }

  return (
    <div className="grid gap-3">
      <h3 className="text-lg text-sky-100">Asteroid</h3>
      <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200">
        <p className="font-semibold text-sky-100">{label}</p>
        <p>{formatCoordinates(asteroid.x, asteroid.y)}</p>
      </div>

      {isScanned ? (
        <div className="rounded-md border border-emerald-400/30 bg-emerald-950/25 p-3 text-sm text-emerald-100">
          <p>Yield multiplier: {asteroid.yieldMultiplier ?? 'n/a'}</p>
          <p>
            Mining rate of a rig sent now:{' '}
            {launchRate !== null
              ? formatMiningRate(launchRate)
              : docksMiningRateUnitsPerMin === null
                ? 'n/a (no built mining docks)'
                : 'n/a'}
          </p>
          <p>Remaining units (scan): {asteroid.scannedRemainingUnits ?? 'n/a'}</p>
          <p>Scanned at: {formatTimestamp(asteroid.scannedAt)}</p>
        </div>
      ) : (
        <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-300">
          <p>Yield multiplier: Unknown (scan required)</p>
          <p>Remaining units: Unknown (scan required)</p>
          <p>Resources: Unknown (scan required)</p>
        </div>
      )}

      {isScanned ? (
        <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200">
          <p className="mb-2 font-semibold text-sky-100">Resources</p>
          {renderComposition(asteroid.composition, resources.name)}
        </div>
      ) : null}

      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 font-semibold text-sky-100">Mining rig activity</p>
        {asteroidOperations.length === 0 ? (
          <p className="m-0 text-slate-300">No active mining operation on this asteroid.</p>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {asteroidOperations.map((operation) => (
              <MiningOperationCard
                key={operation.id}
                operation={operation}
                uiNowMs={uiNowMs}
                isActionPending={isStationActionPending}
                showAsteroidId={false}
                onRecall={(operationId) => {
                  void handleRecallOperation(operationId)
                }}
              />
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3">
        <p className="text-sm font-semibold text-sky-100">Actions</p>
        <button
          type="button"
          className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-left text-sm text-slate-100 transition hover:bg-slate-700/80"
          onClick={() => {
            void handleScanAsteroid()
          }}
        >
          Scan
        </button>
        <button
          type="button"
          disabled={isStationActionPending || !hasAvailableRig}
          className="rounded-md border border-slate-300/35 bg-slate-800/75 px-3 py-2 text-left text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => {
            void handleDeployMiningRig()
          }}
        >
          {hasAvailableRig ? 'Deploy mining rig' : 'No rig available'}
        </button>
        {actionMessage ? <p className="text-xs text-amber-200">{actionMessage}</p> : null}
      </div>
    </div>
  )
}

function formatTimestamp(value: string | undefined) {
  if (!value) {
    return 'n/a'
  }

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return 'n/a'
  }

  return parsed.toLocaleString()
}

/**
 * Lists the resources of an asteroid, richest first.
 *
 * @param composition Share of each resource, from 0 to 1, by resource id.
 * @param resourceName Display name of a resource id, from the catalog.
 */
function renderComposition(
  composition: Record<string, number> | undefined,
  resourceName: (resourceId: string) => string,
) {
  if (!composition) {
    return <p className="text-slate-300">Unavailable</p>
  }

  const entries = Object.entries(composition)
  if (entries.length === 0) {
    return <p className="text-slate-300">Unavailable</p>
  }

  return (
    <ul className="grid gap-1 text-sm">
      {entries
        .sort((a, b) => b[1] - a[1])
        .map(([resourceKey, ratio]) => (
          <li key={resourceKey} className="flex items-center justify-between gap-2">
            <span>{resourceName(resourceKey)}</span>
            <span>{(ratio * 100).toFixed(0)}%</span>
          </li>
        ))}
    </ul>
  )
}
