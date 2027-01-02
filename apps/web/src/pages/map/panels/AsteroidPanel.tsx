import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { trackAction } from '../../../features/effects/actionFeedback'
import { stationSecondaryButtonClassName } from '../../../components/styles'
import { SidePanelTitle } from '../../../components/SidePanel'
import { useState } from 'react'
import type { ApiErrorCode } from '@beltwork/contracts'
import { allocateResourceBreakdown } from '@beltwork/domain'
import { apiErrorCodeOf } from '../../../api/errors'
import { DRIFT_TICK_MS } from '../render/asteroidDrift'
import { useNowMs } from '../../../hooks/useNowMs'
import { formatDuration } from '../../../components/formatDuration'
import { MiningOperationCard } from '../../../components/mining/MiningOperationCard'
import { WaitingTripList } from '../../../components/mining/WaitingTripList'
import {
  formatMiningRate,
  launchMiningRateUnitsPerMin,
} from '../../../components/mining/miningRate'
import {
  formatArrival,
  previewTripToAsteroid,
  type TripPreviewResult,
} from '../../../components/mining/miningTrip'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { scanAsteroid } from '../../../features/station/api'
import { CountedAmount } from '../../../components/effects/CountedAmount'
import { placeStation } from '../../../features/station/stationDrift'
import { useStation } from '../../../features/station/useStation'
import type { MapAsteroid, MapPanelContext } from '../../../types/app'
import { formatCoordinates } from './panelUtils'
import { EmptyState } from '../../../components/feedback/StateMessages'
import { dateLocale, formatPercent, numberFormat } from '../../../i18n/format'

const unitsFormat = numberFormat()
const formatUnits = (units: number) => unitsFormat.format(units)

/** Between two lines of a new scan. */
const SCAN_LINE_MS = 130

/** Also the case of a station without a storage building (ADR-0007, section 8). */
const STORAGE_FULL_MESSAGE = t`Storage is over capacity. Build or upgrade storage, or use up resources, before you launch a rig.`

/**
 * The station generates less than its buildings other than the factories would draw with the rig
 * away (ADR-0007, section 10). A reactor without water gives the same baseline at every level, so
 * the message names the water too.
 */
const INSUFFICIENT_POWER_MESSAGE = t`Not enough power to launch this rig. Build or upgrade the fusion reactor, supply it with water, or wait for a rig to return.`

const SCANNER_REQUIRED_MESSAGE = t`No built scanner. Build the Scanner and Survey to scan asteroids.`

const OUT_OF_RANGE_MESSAGE = t`This asteroid is beyond your scanner range. Upgrade the scanner to reach it.`

const SCAN_REQUIRED_MESSAGE = t`Scan this asteroid before you send a rig to it.`

const DOCKS_REQUIRED_MESSAGE = t`No built mining docks. Build the Mining Docks to send rigs.`

const NO_RIG_AVAILABLE_MESSAGE = t`Every rig is out. Wait for one to come home, recall one, or upgrade the docks for more rigs.`

const QUEUE_FULL_MESSAGE = t`Every rig is out and the mining queue is full. Cancel a waiting trip, or wait for a rig to come home.`

/** A recall gives units back to an asteroid, so a new scan may find some (ADR-0010). */
const ASTEROID_EXHAUSTED_MESSAGE = t`Your last scan found no units left on this asteroid. Scan it again, or pick another one.`

const OWN_RIG_MESSAGE = t`One of your rigs is already on this asteroid or on its way. Pick another one, or wait until it flies home.`

const ALREADY_QUEUED_MESSAGE = t`A trip to this asteroid already waits in your mining queue.`

/** For the refusals whose cause the player can act on. */
const LAUNCH_REFUSAL_MESSAGES: Readonly<Partial<Record<ApiErrorCode, string>>> = {
  storage_full: STORAGE_FULL_MESSAGE,
  insufficient_power: INSUFFICIENT_POWER_MESSAGE,
  scan_required: SCAN_REQUIRED_MESSAGE,
  asteroid_exhausted: ASTEROID_EXHAUSTED_MESSAGE,
  asteroid_has_rig: OWN_RIG_MESSAGE,
  vip_required: NO_RIG_AVAILABLE_MESSAGE,
}

const SCAN_REFUSAL_MESSAGES: Readonly<Partial<Record<ApiErrorCode, string>>> = {
  scanner_required: SCANNER_REQUIRED_MESSAGE,
  out_of_range: OUT_OF_RANGE_MESSAGE,
}

/** The server decides again on every scan. */
function scanBlockedReason(hasScanArea: boolean, asteroid: MapAsteroid): string | null {
  if (!hasScanArea) {
    return SCANNER_REQUIRED_MESSAGE
  }
  return asteroid.inScanRange ? null : OUT_OF_RANGE_MESSAGE
}

/** What a launch would do about a rig: take one, wait for one, or neither. */
type RigChoice = 'free' | 'queue' | 'queue_full' | 'none'

/** What of the station already goes to the asteroid. A VIP may queue a trip behind their own rig. */
type OwnTrip = 'rig' | 'waiting' | null

type LaunchBlock = {
  label: string
  message: string
}

/**
 * In the order the player can fix the causes. The server decides again on every launch and also
 * checks storage and power.
 */
function launchBlock(
  hasDocks: boolean,
  rigChoice: RigChoice,
  isScanned: boolean,
  ownTrip: OwnTrip,
  trip: TripPreviewResult,
): LaunchBlock | null {
  if (!hasDocks) {
    return { label: t`No mining docks`, message: DOCKS_REQUIRED_MESSAGE }
  }
  if (rigChoice === 'none' || rigChoice === 'queue_full') {
    return {
      label: t`No rig available`,
      message: rigChoice === 'none' ? NO_RIG_AVAILABLE_MESSAGE : QUEUE_FULL_MESSAGE,
    }
  }
  if (ownTrip === 'waiting') {
    return { label: t`Already queued`, message: ALREADY_QUEUED_MESSAGE }
  }
  if (ownTrip === 'rig' && rigChoice === 'free') {
    return { label: t`Rig already there`, message: OWN_RIG_MESSAGE }
  }
  if (!isScanned) {
    return { label: t`Scan required`, message: SCAN_REQUIRED_MESSAGE }
  }
  if (trip.kind === 'exhausted') {
    return { label: t`Asteroid exhausted`, message: ASTEROID_EXHAUSTED_MESSAGE }
  }
  return null
}

type AsteroidPanelProps = {
  asteroid: MapAsteroid
  context: MapPanelContext
}

export function AsteroidPanel({ asteroid }: AsteroidPanelProps) {
  const isScanned = asteroid.isScanned
  const label = isScanned ? (asteroid.name ?? t`Unknown Asteroid`) : t`Unknown Asteroid`
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  /**
   * The date of the player's scan in this panel, which plays its entrance. A launch or an arrival
   * renews the date too, and plays nothing.
   */
  const [scan, setScan] = useState<{ replaces?: string; scannedAt?: string } | null>(null)
  if (scan !== null && scan.scannedAt === undefined && asteroid.scannedAt !== scan.replaces) {
    setScan({ ...scan, scannedAt: asteroid.scannedAt })
  }
  const { resources } = useCatalog()
  const {
    activeMiningOperations,
    miningQueue,
    docksMiningRateUnitsPerMin,
    miningRig,
    playerStation,
    deployMiningRigToAsteroid,
    cancelWaitingTripById,
    recallMiningOperationById,
    isStationActionPending,
    mapSnapshot,
    miningRigCapacity,
    refreshMapSnapshot,
  } = useStation()
  const scanBlocked = scanBlockedReason(mapSnapshot.scanArea !== null, asteroid)
  const asteroidOperations = activeMiningOperations.filter(
    (operation) => operation.asteroidId === asteroid.id,
  )
  const waitingTrips = miningQueue.trips.filter((waiting) => waiting.asteroidId === asteroid.id)
  const rigChoice: RigChoice =
    activeMiningOperations.length < miningRigCapacity
      ? 'free'
      : miningQueue.capacity === 0
        ? 'none'
        : miningQueue.trips.length < miningQueue.capacity
          ? 'queue'
          : 'queue_full'
  const launchRate = launchMiningRateUnitsPerMin(
    docksMiningRateUnitsPerMin,
    asteroid.yieldMultiplier,
  )
  const nowMs = useNowMs(true, DRIFT_TICK_MS)
  const trip = previewTripToAsteroid({
    miningRig,
    docksMiningRateUnitsPerMin,
    station: playerStation && placeStation(playerStation, nowMs),
    asteroid,
  })
  const hasOwnRig = asteroidOperations.some(({ status }) => status !== 'returning')
  const ownTrip = waitingTrips.length > 0 ? 'waiting' : hasOwnRig ? 'rig' : null
  const launchBlocked = launchBlock(miningRig !== null, rigChoice, isScanned, ownTrip, trip)
  const occupiedUntilMs =
    asteroidOperations.every(({ status }) => status !== 'mining') &&
    asteroid.occupiedUntilMs !== undefined &&
    asteroid.occupiedUntilMs > nowMs
      ? asteroid.occupiedUntilMs
      : null
  const wouldTurnBack =
    occupiedUntilMs !== null &&
    launchBlocked === null &&
    rigChoice === 'free' &&
    trip.kind === 'trip' &&
    nowMs + trip.preview.travelMs < occupiedUntilMs
  const ownRigTurnsBack =
    occupiedUntilMs !== null &&
    asteroidOperations.some(
      ({ status, phaseFinishAt }) =>
        status === 'flying_to_destination' &&
        phaseFinishAt !== null &&
        Date.parse(phaseFinishAt) < occupiedUntilMs,
    )

  async function handleScanAsteroid() {
    try {
      await trackAction(scanAsteroid(asteroid.id), 'scan.done')
      setScan({ replaces: asteroid.scannedAt })
      try {
        await refreshMapSnapshot()
      } catch {
        // Keep the success message if the scan worked even if the refresh fails.
      }
      setActionMessage(t`Scan completed.`)
    } catch (error) {
      const code = apiErrorCodeOf(error)
      setActionMessage((code === null ? undefined : SCAN_REFUSAL_MESSAGES[code]) ?? t`Scan failed.`)
    }
  }

  async function handleDeployMiningRig() {
    try {
      await deployMiningRigToAsteroid(asteroid.id, rigChoice === 'queue')
      setActionMessage(
        rigChoice === 'queue'
          ? t`Trip added to the queue. It starts when a rig is home.`
          : t`Mining rig deployed.`,
      )
    } catch (error) {
      const code = apiErrorCodeOf(error)
      setActionMessage(
        (code === null ? undefined : LAUNCH_REFUSAL_MESSAGES[code]) ??
          t`Mining rig deployment failed.`,
      )
    }
  }

  async function handleCancelWaitingTrip(tripId: string) {
    try {
      await cancelWaitingTripById(tripId)
      setActionMessage(t`Waiting trip cancelled.`)
    } catch {
      setActionMessage(t`Waiting trip cancel failed.`)
    }
  }

  async function handleRecallOperation(operationId: string) {
    try {
      await recallMiningOperationById(operationId)
      setActionMessage(t`Mining rig recalled.`)
    } catch {
      setActionMessage(t`Mining rig recall failed.`)
    }
  }

  return (
    <div className="grid gap-3">
      <SidePanelTitle>
        <Trans>Asteroid</Trans>
      </SidePanelTitle>
      <div role="group" aria-label={t`Actions`} className="grid gap-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-guide="scan"
            disabled={scanBlocked !== null}
            className={`${stationSecondaryButtonClassName} text-center`}
            onClick={() => {
              void handleScanAsteroid()
            }}
          >
            <Trans>Scan</Trans>
          </button>
          <button
            type="button"
            data-guide="deploy"
            disabled={isStationActionPending || launchBlocked !== null}
            className={`${stationSecondaryButtonClassName} text-center`}
            onClick={() => {
              void handleDeployMiningRig()
            }}
          >
            {launchBlocked?.label ??
              (rigChoice === 'queue' ? t`Add trip to queue` : t`Deploy mining rig`)}
          </button>
        </div>
        {scanBlocked ? <p className="text-xs text-slate-300">{scanBlocked}</p> : null}
        {launchBlocked ? <p className="text-xs text-slate-300">{launchBlocked.message}</p> : null}
        {occupiedUntilMs === null ? null : (
          <p className="text-xs text-amber-200">
            <Trans>
              Another player&apos;s rig is mining here and leaves{' '}
              {formatArrival(occupiedUntilMs, nowMs)}.
            </Trans>
            {wouldTurnBack ? (
              <>
                {' '}
                <Trans>A rig you send now arrives before that, so it would turn back empty.</Trans>
              </>
            ) : null}
            {ownRigTurnsBack ? (
              <>
                {' '}
                <Trans>Your rig arrives before that, so it will turn back empty.</Trans>
              </>
            ) : null}
          </p>
        )}
        {actionMessage ? (
          <p key={actionMessage} className="animate-notice-in text-xs text-amber-200">
            {actionMessage}
          </p>
        ) : null}
      </div>
      <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200">
        <p className="font-semibold text-sky-100">{label}</p>
        <p>{formatCoordinates(asteroid.x, asteroid.y)}</p>
        <p>
          <Trans>
            Drift: {Math.round(Math.hypot(asteroid.drift.x, asteroid.drift.y))} units per hour
          </Trans>
        </p>
      </div>

      {isScanned ? (
        <ResourcesLeft
          key={scan?.scannedAt ?? 'before'}
          asteroid={asteroid}
          resourceName={resources.name}
          isNewScan={scan?.scannedAt !== undefined}
        />
      ) : null}

      {isScanned ? (
        <div className="rounded-md border border-emerald-400/30 bg-emerald-950/25 p-3 text-sm text-emerald-100">
          <p>
            <Trans>
              Yield multiplier:{' '}
              {asteroid.yieldMultiplier === undefined
                ? t`n/a`
                : numberFormat().format(asteroid.yieldMultiplier)}
            </Trans>
          </p>
          <p>
            <Trans>
              Mining rate of a rig sent now:{' '}
              {launchRate !== null
                ? formatMiningRate(launchRate)
                : docksMiningRateUnitsPerMin === null
                  ? t`n/a (no built mining docks)`
                  : t`n/a`}
            </Trans>
          </p>
        </div>
      ) : (
        <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-300">
          <p>
            <Trans>Yield multiplier: Unknown (scan required)</Trans>
          </p>
          <p>
            <Trans>Resources left: Unknown (scan required)</Trans>
          </p>
        </div>
      )}

      {isScanned ? (
        <div className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200">
          <p className="mb-2 font-semibold text-sky-100">
            <Trans>Trip of a rig sent now</Trans>
          </p>
          {renderTripPreview(trip, resources.name)}
        </div>
      ) : null}

      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 font-semibold text-sky-100">
          <Trans>Mining rig activity</Trans>
        </p>
        {asteroidOperations.length === 0 ? (
          <EmptyState>
            <Trans>No active mining operation on this asteroid.</Trans>
          </EmptyState>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {asteroidOperations.map((operation) => (
              <MiningOperationCard
                key={operation.id}
                operation={operation}
                isActionPending={isStationActionPending}
                showAsteroidId={false}
                onRecall={(operationId) => {
                  void handleRecallOperation(operationId)
                }}
              />
            ))}
          </ul>
        )}
        <WaitingTripList
          trips={waitingTrips}
          isActionPending={isStationActionPending}
          showAsteroidId={false}
          onCancel={(tripId) => {
            void handleCancelWaitingTrip(tripId)
          }}
        />
      </div>
    </div>
  )
}

function formatTimestamp(value: string | undefined) {
  if (!value) {
    return t`n/a`
  }

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return t`n/a`
  }

  return parsed.toLocaleString(dateLocale())
}

/**
 * What the player's last scan found, richest resource first. A rig mines every resource in the
 * share of the composition, so the units left split the same way as a haul.
 */
function ResourcesLeft({
  asteroid,
  resourceName,
  isNewScan,
}: {
  asteroid: MapAsteroid
  resourceName: (resourceId: string) => string
  /** The player just made it: the amount counts up and the lines come one after the other. */
  isNewScan: boolean
}) {
  const { composition, scannedRemainingUnits } = asteroid
  const shares = Object.entries(composition ?? {}).sort((a, b) => b[1] - a[1])
  const unitsLeft = new Map(
    composition === undefined || scannedRemainingUnits === undefined
      ? []
      : allocateResourceBreakdown(scannedRemainingUnits, composition),
  )

  return (
    <section
      aria-label={t`Resources left`}
      className="rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-200"
    >
      <p className="font-semibold text-sky-100">
        <Trans>Resources left</Trans>
      </p>
      <p className="bw-figure text-4xl leading-tight font-semibold text-sky-50">
        {scannedRemainingUnits === undefined ? (
          t`n/a`
        ) : (
          <CountedAmount
            amount={scannedRemainingUnits}
            format={formatUnits}
            countsAfterMs={isNewScan ? 0 : null}
          />
        )}
        <span className="ml-1.5 text-sm font-normal text-slate-300">
          <Trans>units</Trans>
        </span>
      </p>
      <p className="mb-2 text-xs text-slate-400">
        <Trans>At your last scan: {formatTimestamp(asteroid.scannedAt)}</Trans>
      </p>
      {shares.length === 0 ? (
        <p className="text-slate-300">
          <Trans>Unavailable</Trans>
        </p>
      ) : (
        <ul className="grid gap-1">
          {shares.map(([resourceKey, share], index) => (
            <li
              key={resourceKey}
              className={`grid grid-cols-[1fr_auto_3rem] items-baseline gap-2 ${isNewScan ? 'animate-item-in' : ''}`}
              style={isNewScan ? { animationDelay: `${(index + 1) * SCAN_LINE_MS}ms` } : undefined}
            >
              <span>{resourceName(resourceKey)}</span>
              <span className="font-medium">
                {scannedRemainingUnits === undefined
                  ? t`n/a`
                  : unitsFormat.format(unitsLeft.get(resourceKey) ?? 0)}
              </span>
              <span className="text-right text-xs text-slate-400">{formatPercent(share, 0)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function renderTripPreview(trip: TripPreviewResult, resourceName: (resourceId: string) => string) {
  if (trip.kind === 'unknown') {
    return (
      <p className="text-slate-300">
        <Trans>Unavailable</Trans>
      </p>
    )
  }
  if (trip.kind === 'exhausted') {
    return (
      <EmptyState>
        <Trans>No units left at the last scan.</Trans>
      </EmptyState>
    )
  }

  const { preview } = trip
  return (
    <div className="grid gap-1">
      <p>
        <Trans>Haul: {preview.haulUnits} units</Trans>
      </p>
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
      <p>
        <Trans>Flight out: {formatDuration(preview.travelMs / 1000)}</Trans>
      </p>
      <p>
        <Trans>Mining: {formatDuration(preview.miningMs / 1000)}</Trans>
      </p>
      <p>
        <Trans>Flight home: {formatDuration(preview.travelMs / 1000)}</Trans>
      </p>
      <p className="font-semibold">
        <Trans>Round trip: {formatDuration(preview.roundTripMs / 1000)}</Trans>
      </p>
      <p className="text-xs text-slate-400">
        <Trans>
          From your last scan. Another player's launch since then may leave fewer units.
        </Trans>
      </p>
    </div>
  )
}
