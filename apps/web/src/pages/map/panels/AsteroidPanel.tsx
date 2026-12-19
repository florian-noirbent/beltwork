import { useState } from 'react'
import type { ApiErrorCode } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../../api/errors'
import { formatDuration } from '../../../components/formatDuration'
import { MiningOperationCard } from '../../../components/mining/MiningOperationCard'
import {
  formatMiningRate,
  launchMiningRateUnitsPerMin,
} from '../../../components/mining/miningRate'
import {
  previewTripToAsteroid,
  type TripPreviewResult,
} from '../../../components/mining/miningTrip'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { scanAsteroid } from '../../../features/station/api'
import { useStation } from '../../../features/station/useStation'
import type { MapAsteroid, MapPanelContext } from '../../../types/app'
import { formatCoordinates } from './panelUtils'
import { EmptyState } from '../../../components/feedback/StateMessages'

/**
 * Shown when the API refuses a launch with `409 storage_full`: the station is over its storage
 * capacity (ADR-0007, section 8), which is also the case of a station without a storage building.
 */
const STORAGE_FULL_MESSAGE =
  'Storage is over capacity. Build or upgrade storage, or use up resources, before you launch a rig.'

/**
 * Shown when the API refuses a launch with `409 insufficient_power`: the station generates less
 * power than its docks and other buildings that are not factories would draw with the rig away
 * (ADR-0007, section 10). That is the case of a station without a fusion reactor, and, since each
 * rig away draws power of its own (roadmap item `P5-07`), of a station whose reactor is too small
 * or out of water for one more rig. A reactor without water gives the same baseline at every
 * level, so the message names the water too.
 */
const INSUFFICIENT_POWER_MESSAGE =
  'Not enough power to launch this rig. Build or upgrade the fusion reactor, supply it with water, or wait for a rig to return.'

/**
 * Shown when the station has no built scanner (decision D18): the map body has no scan area, and
 * the API refuses a scan with `409 scanner_required`.
 */
const SCANNER_REQUIRED_MESSAGE = 'No built scanner. Build the Scanner and Survey to scan asteroids.'

/**
 * Shown when the asteroid lies beyond the station's scan range: the map marks it out of range,
 * and the API refuses a scan with `409 out_of_range`.
 */
const OUT_OF_RANGE_MESSAGE =
  'This asteroid is beyond your scanner range. Upgrade the scanner to reach it.'

/** Shown when the player has never scanned the asteroid: the API refuses a launch with `409 scan_required`. */
const SCAN_REQUIRED_MESSAGE = 'Scan this asteroid before you send a rig to it.'

/**
 * Shown when the station has no built mining docks: the snapshot has no rig, and the API refuses
 * a launch with `409 no_available_mining_rig`.
 */
const DOCKS_REQUIRED_MESSAGE = 'No built mining docks. Build the Mining Docks to send rigs.'

/**
 * Shown when every rig of the docks is out: the API refuses a launch with
 * `409 no_available_mining_rig`.
 */
const NO_RIG_AVAILABLE_MESSAGE =
  'Every rig is out. Wait for one to come home, recall one, or upgrade the docks for more rigs.'

/**
 * Shown when the player's last scan found no units left, and when the API refuses a launch with
 * `409 asteroid_exhausted` (ADR-0010). A recall gives units back to an asteroid, so a new scan
 * may find some.
 */
const ASTEROID_EXHAUSTED_MESSAGE =
  'Your last scan found no units left on this asteroid. Scan it again, or pick another one.'

/** The messages of the launch refusals whose cause the player can act on, by error code. */
const LAUNCH_REFUSAL_MESSAGES: Readonly<Partial<Record<ApiErrorCode, string>>> = {
  storage_full: STORAGE_FULL_MESSAGE,
  insufficient_power: INSUFFICIENT_POWER_MESSAGE,
  scan_required: SCAN_REQUIRED_MESSAGE,
  asteroid_exhausted: ASTEROID_EXHAUSTED_MESSAGE,
}

/** The messages of the scan refusals, by error code. */
const SCAN_REFUSAL_MESSAGES: Readonly<Partial<Record<ApiErrorCode, string>>> = {
  scanner_required: SCANNER_REQUIRED_MESSAGE,
  out_of_range: OUT_OF_RANGE_MESSAGE,
}

/**
 * Why the scan button is disabled, from the map: the station has no scan area, or the asteroid
 * lies outside it. The server decides again on every scan.
 *
 * @returns The reason shown under the button, or `null` when the player may scan.
 */
function scanBlockedReason(hasScanArea: boolean, asteroid: MapAsteroid): string | null {
  if (!hasScanArea) {
    return SCANNER_REQUIRED_MESSAGE
  }
  return asteroid.inScanRange ? null : OUT_OF_RANGE_MESSAGE
}

/** Why the launch button is disabled: its label and the reason shown under it. */
type LaunchBlock = {
  label: string
  message: string
}

/**
 * Why the launch is disabled, from what the client knows, in the order the player can fix the
 * causes: docks, a free rig, a scan, units left. The server decides again on every launch and
 * also checks storage and power, which the panel names when it refuses.
 *
 * @returns The block, or `null` when the player may launch.
 */
function launchBlock(
  hasDocks: boolean,
  hasAvailableRig: boolean,
  isScanned: boolean,
  trip: TripPreviewResult,
): LaunchBlock | null {
  if (!hasDocks) {
    return { label: 'No mining docks', message: DOCKS_REQUIRED_MESSAGE }
  }
  if (!hasAvailableRig) {
    return { label: 'No rig available', message: NO_RIG_AVAILABLE_MESSAGE }
  }
  if (!isScanned) {
    return { label: 'Scan required', message: SCAN_REQUIRED_MESSAGE }
  }
  if (trip.kind === 'exhausted') {
    return { label: 'Asteroid exhausted', message: ASTEROID_EXHAUSTED_MESSAGE }
  }
  return null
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
    miningRig,
    playerStation,
    deployMiningRigToAsteroid,
    recallMiningOperationById,
    isStationActionPending,
    mapSnapshot,
    miningRigCapacity,
    refreshMapSnapshot,
    uiNowMs,
  } = useStation()
  const scanBlocked = scanBlockedReason(mapSnapshot.scanArea !== null, asteroid)
  const asteroidOperations = activeMiningOperations.filter(
    (operation) => operation.asteroidId === asteroid.id,
  )
  const hasAvailableRig = (activeMiningOperations?.length ?? 0) < (miningRigCapacity ?? 0)
  const launchRate = launchMiningRateUnitsPerMin(
    docksMiningRateUnitsPerMin,
    asteroid.yieldMultiplier,
  )
  const trip = previewTripToAsteroid({
    miningRig,
    docksMiningRateUnitsPerMin,
    station: playerStation,
    asteroid,
  })
  const launchBlocked = launchBlock(miningRig !== null, hasAvailableRig, isScanned, trip)

  async function handleScanAsteroid() {
    try {
      await scanAsteroid(asteroid.id)
      try {
        await refreshMapSnapshot()
      } catch {
        // Keep success message if scan worked even if refresh request fails.
      }
      setActionMessage(`Scan completed for target ${asteroid.id}.`)
    } catch (error) {
      const code = apiErrorCodeOf(error)
      setActionMessage(
        (code === null ? undefined : SCAN_REFUSAL_MESSAGES[code]) ??
          `Scan failed for target ${asteroid.id}.`,
      )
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

      {isScanned ? (
        <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200">
          <p className="mb-2 font-semibold text-sky-100">Trip of a rig sent now</p>
          {renderTripPreview(trip, resources.name)}
        </div>
      ) : null}

      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 font-semibold text-sky-100">Mining rig activity</p>
        {asteroidOperations.length === 0 ? (
          <EmptyState>No active mining operation on this asteroid.</EmptyState>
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
          disabled={scanBlocked !== null}
          className="rounded-md border border-slate-300/20 bg-slate-800/75 px-3 py-2 text-left text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => {
            void handleScanAsteroid()
          }}
        >
          Scan
        </button>
        {scanBlocked ? <p className="text-xs text-slate-300">{scanBlocked}</p> : null}
        <button
          type="button"
          disabled={isStationActionPending || launchBlocked !== null}
          className="rounded-md border border-slate-300/20 bg-slate-800/75 px-3 py-2 text-left text-sm text-slate-100 transition hover:bg-slate-700/80 disabled:cursor-not-allowed disabled:opacity-60"
          onClick={() => {
            void handleDeployMiningRig()
          }}
        >
          {launchBlocked?.label ?? 'Deploy mining rig'}
        </button>
        {launchBlocked ? <p className="text-xs text-slate-300">{launchBlocked.message}</p> : null}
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

/**
 * Shows the preview of a launch now (`previewTripToAsteroid`): the haul and its resources, then
 * the time of each part of the trip.
 *
 * @param trip The preview, or why there is none.
 * @param resourceName Display name of a resource id, from the catalog.
 */
function renderTripPreview(trip: TripPreviewResult, resourceName: (resourceId: string) => string) {
  if (trip.kind === 'unknown') {
    return <p className="text-slate-300">Unavailable</p>
  }
  if (trip.kind === 'exhausted') {
    return <EmptyState>No units left at the last scan.</EmptyState>
  }

  const { preview } = trip
  return (
    <div className="grid gap-1">
      <p>Haul: {preview.haulUnits} units</p>
      <ul className="grid gap-1 text-sm">
        {[...preview.cargo]
          .sort((a, b) => b[1] - a[1])
          .map(([resourceKey, units]) => (
            <li key={resourceKey} className="flex items-center justify-between gap-2">
              <span>{resourceName(resourceKey)}</span>
              <span>{units}</span>
            </li>
          ))}
      </ul>
      <p>Flight out: {formatDuration(preview.travelMs / 1000)}</p>
      <p>Mining: {formatDuration(preview.miningMs / 1000)}</p>
      <p>Flight home: {formatDuration(preview.travelMs / 1000)}</p>
      <p className="font-semibold">Round trip: {formatDuration(preview.roundTripMs / 1000)}</p>
      <p className="text-xs text-slate-400">
        From your last scan. Another player's launch since then may leave fewer units.
      </p>
    </div>
  )
}
