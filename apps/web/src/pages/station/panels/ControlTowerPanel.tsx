import { useState } from 'react'
import { ErrorState, LoadingState } from '../../../components/feedback/StateMessages'
import { ProgressBar } from '../../../components/ProgressBar'
import { SidePanel, SidePanelTitle } from '../../../components/SidePanel'
import { CrateContents } from '../../../components/station/CrateContents'
import { stationSecondaryButtonClassName } from '../../../components/styles'
import { useCatalog } from '../../../features/catalog/useCatalog'
import { trackAction } from '../../../features/effects/actionFeedback'
import { requestHelp, withdrawHelpRequest, type HelpState } from '../../../features/help/api'
import { helpErrorMessage } from '../../../features/help/helpErrors'
import type { Help } from '../../../features/help/useHelp'
import { getStationIconPath } from '../../../features/station/iconPaths'
import { useStation } from '../../../features/station/useStation'
import { useNowMs } from '../../../hooks/useNowMs'
import type { HelpCrate, StationTier } from '../../../types/app'
import { formatDurationMs, formatUnits } from '../../market/marketFormat'

type ControlTowerPanelProps = {
  isOpen: boolean
  help: Help
  onClose: () => void
}

/** The rank of the station, the belt reputation of its player and the help crates (ADR-0023). */
export function ControlTowerPanel({ isOpen, help, onClose }: ControlTowerPanelProps) {
  const { playerStation } = useStation()
  const { state, hasFailed, reload } = help

  return (
    <SidePanel isOpen={isOpen} label="Control tower" onClose={onClose}>
      <div className="grid gap-4 text-sm text-slate-200">
        <SidePanelTitle>Control tower</SidePanelTitle>
        {playerStation === null ? null : (
          <StationRank tier={playerStation.tier} stationId={playerStation.id} />
        )}
        {state !== null ? (
          <>
            <p className="m-0 flex justify-between gap-2">
              <span className="text-slate-300">Belt reputation</span>
              <span className="font-medium text-slate-50 tabular-nums">
                {formatUnits(state.beltReputation)}
              </span>
            </p>
            <HelpSection state={state} help={help} />
          </>
        ) : hasFailed ? (
          <ErrorState message="The help crates could not be loaded." onRetry={reload} />
        ) : (
          <LoadingState>Loading the help crates...</LoadingState>
        )}
      </div>
    </SidePanel>
  )
}

function StationRank({ tier, stationId }: { tier: StationTier; stationId: string }) {
  const { next, totalLevels, minTotalLevels } = tier
  return (
    <section aria-label="Station rank" className="flex items-center gap-3">
      <img
        src={getStationIconPath(tier.tier, stationId)}
        alt=""
        className="size-16 shrink-0 object-contain"
      />
      <div className="grid min-w-0 flex-1 gap-1.5">
        <p className="m-0 font-display text-base font-medium text-slate-50">{tier.name}</p>
        {next === null ? (
          <p className="m-0 text-xs text-slate-300">Highest rank</p>
        ) : (
          <>
            <ProgressBar
              progress={(totalLevels - minTotalLevels) / (next.minTotalLevels - minTotalLevels)}
              colorClassName="bg-sky-400"
              label={`Progress to ${next.name}`}
            />
            <p className="m-0 flex justify-between gap-2 text-xs text-slate-300">
              <span>Next: {next.name}</span>
              <span className="tabular-nums">
                {totalLevels} / {next.minTotalLevels} levels
              </span>
            </p>
          </>
        )}
      </div>
    </section>
  )
}

function HelpSection({ state, help }: { state: HelpState; help: Help }) {
  const { options, request, nextRequestAtMs, requestsLeft, incoming } = state
  const nowMs = useNowMs(request !== null || nextRequestAtMs !== null || incoming.length > 0, 1_000)
  const [isPending, setIsPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function order(answer: Promise<HelpState>) {
    setIsPending(true)
    setError(null)
    try {
      help.apply(await trackAction(answer))
    } catch (refusal) {
      setError(helpErrorMessage(refusal))
      help.reload()
    } finally {
      setIsPending(false)
    }
  }

  return (
    <section aria-label="Help request" className="grid gap-2">
      <h4 className="m-0 font-medium text-slate-50">Help request</h4>
      {error === null ? null : (
        <p role="alert" className="m-0 animate-notice-in text-rose-300">
          {error}
        </p>
      )}
      {options.length > 0 ? (
        <>
          <p className="m-0 flex justify-between gap-2 text-slate-300">
            <span>Pick a crate to ask for</span>
            <span className="shrink-0">{requestsLeft} left today</span>
          </p>
          <ul aria-label="Help crates" className="bw-stagger -mx-2 my-0 grid list-none p-0">
            {options.map((crate) => (
              <CrateOption
                key={crate.id}
                crate={crate}
                isDisabled={isPending}
                onPick={() => void order(requestHelp(crate.id))}
              />
            ))}
          </ul>
        </>
      ) : null}
      {request === null ? null : (
        <>
          <CrateContents resources={request.resources} />
          <div className="flex items-center justify-between gap-2">
            <p className="m-0 grid">
              <span className="text-emerald-200">Waiting for a player to send it</span>
              <span className="text-xs text-slate-300 tabular-nums">
                Expires in {formatDurationMs(Math.max(0, request.expiresAtMs - nowMs))}
              </span>
            </p>
            <button
              type="button"
              disabled={isPending}
              onClick={() => void order(withdrawHelpRequest())}
              className={stationSecondaryButtonClassName}
            >
              Withdraw
            </button>
          </div>
        </>
      )}
      {incoming.map((crate) => (
        <div key={crate.id} className="grid gap-1">
          <p className="m-0 flex justify-between gap-2 text-emerald-200">
            <span>On its way from {crate.senderName ?? 'a former player'}</span>
            <span className="shrink-0 tabular-nums">
              {crate.arriveAtMs > nowMs ? formatDurationMs(crate.arriveAtMs - nowMs) : 'Docking'}
            </span>
          </p>
          <CrateContents resources={crate.resources} />
        </div>
      ))}
      {nextRequestAtMs === null ? null : (
        <p className="m-0 flex justify-between gap-2 text-slate-300">
          <span>Next request in</span>
          <span className="tabular-nums">
            {formatDurationMs(Math.max(0, nextRequestAtMs - nowMs))}
          </span>
        </p>
      )}
    </section>
  )
}

type CrateOptionProps = {
  crate: HelpCrate
  isDisabled: boolean
  onPick: () => void
}

/** A click anywhere on it asks for the crate. The button lies under the list of the goods. */
function CrateOption({ crate, isDisabled, onPick }: CrateOptionProps) {
  const { resources } = useCatalog()
  const label = crate.resources
    .map(({ amount, resourceKey }) => `${formatUnits(amount)} ${resources.name(resourceKey)}`)
    .join(' and ')
  return (
    <li className="bw-press-card relative py-1 not-first:before:absolute not-first:before:top-0 not-first:before:left-1/2 not-first:before:h-px not-first:before:w-16 not-first:before:-translate-x-1/2 not-first:before:bg-slate-300/25">
      <button
        type="button"
        aria-label={`Ask for ${label}`}
        disabled={isDisabled}
        onClick={onPick}
        className="absolute inset-x-0 inset-y-1 cursor-pointer rounded-lg transition hover:bg-emerald-400/10 active:bg-emerald-400/20 disabled:cursor-not-allowed disabled:bg-transparent"
      />
      <div className="pointer-events-none relative px-2 py-2">
        <CrateContents resources={crate.resources} />
      </div>
    </li>
  )
}
