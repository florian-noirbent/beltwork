import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { StationProfileResponse } from '@beltwork/contracts'
import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorState, LoadingState } from '../../../components/feedback/StateMessages'
import { SidePanelTitle } from '../../../components/SidePanel'
import { CommanderPortrait } from '../../../components/station/CommanderPortrait'
import { leaderboardStationPath } from '../../../features/leaderboard/leaderboardLinks'
import { fetchStationProfile } from '../../../features/station/api'
import { useStation } from '../../../features/station/useStation'
import { formatTimeAgo } from '../../../features/station/lastSeen'
import { formatUnits } from '../../market/marketFormat'
import { useNowMs } from '../../../hooks/useNowMs'
import { usePollingFeed } from '../../../hooks/usePollingFeed'
import type { HelpRequest, MapPanelContext, MapStation } from '../../../types/app'
import { stationButtonClassName } from '../../../components/styles'
import { courseText } from '../courseText'
import { HelpCrateCard, OwnHelpRequest } from './HelpCrateCard'
import { formatCoordinates } from './panelUtils'

type StationPanelProps = {
  station: MapStation
  context: MapPanelContext
}

export function StationPanel({ station, context }: StationPanelProps) {
  const { playerStation } = useStation()
  const { helpRequest } = station
  const isOwn = station.id === playerStation?.id
  /** It leaves the map at once, so the panel keeps it to say what it gave. */
  const [sent, setSent] = useState<{ stationId: string; request: HelpRequest } | null>(null)
  const isSent =
    sent?.stationId === station.id && (helpRequest === null || helpRequest.id === sent.request.id)
  return (
    <div className="grid gap-3 text-sm text-slate-200">
      <SidePanelTitle>{station.name}</SidePanelTitle>
      {isSent ? (
        <p role="status" className="m-0 text-emerald-200">
          <Trans>Help crate sent: +{formatUnits(sent.request.reputation)} belt reputation</Trans>
        </p>
      ) : helpRequest === null ? null : isOwn ? (
        <OwnHelpRequest request={helpRequest} />
      ) : (
        <HelpCrateCard
          key={helpRequest.id}
          request={helpRequest}
          context={context}
          onSent={() => setSent({ stationId: station.id, request: helpRequest })}
        />
      )}
      <StationOwner key={station.id} stationId={station.id} />
      <StationPosition station={station} />
    </div>
  )
}

function StationPosition({ station }: Pick<StationPanelProps, 'station'>) {
  const { playerStation, drift } = useStation()
  const nowMs = useNowMs(station.course !== null, 10_000)
  const course = courseText(station, nowMs)
  return (
    <>
      <p className="m-0 text-slate-400">{formatCoordinates(station.x, station.y)}</p>
      {station.course === null ? null : (
        <p className="m-0 text-slate-400">
          <Trans>
            Course to {formatCoordinates(station.course.to.x, station.course.to.y)}. {course}.
          </Trans>
        </p>
      )}
      {drift !== null && station.id === playerStation?.id ? (
        <p className="m-0 text-slate-400">
          <Trans>
            Drag your station on the map to where it should drift. Drop it on itself to park it.
          </Trans>
        </p>
      ) : null}
    </>
  )
}

/** Loaded once for each selected station: the map snapshot holds only what every station shows. */
function StationOwner({ stationId }: { stationId: string }) {
  const load = useCallback(() => fetchStationProfile(stationId), [stationId])
  const { status, snapshot: profile, refresh } = usePollingFeed(load, null)

  if (status === 'error') {
    return <ErrorState message={t`The commander could not be loaded.`} onRetry={refresh} />
  }
  if (profile === null) {
    return (
      <LoadingState>
        <Trans>Loading the commander...</Trans>
      </LoadingState>
    )
  }
  const { standing } = profile
  return (
    <>
      <div className="flex items-center gap-3">
        <CommanderPortrait
          portrait={profile.portrait}
          className="size-20 shrink-0 rounded-2xl ring-1 ring-sky-300/20"
        />
        <div className="grid gap-1">
          <Presence profile={profile} />
          {standing === null ? (
            <p className="m-0 text-slate-400">
              <Trans>Not on the leaderboard yet</Trans>
            </p>
          ) : (
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-slate-400">
                <Trans>Rank</Trans>
              </dt>
              <dd className="m-0 font-medium tabular-nums">#{standing.rank}</dd>
              <dt className="text-slate-400">
                <Trans>Score</Trans>
              </dt>
              <dd className="m-0 font-medium tabular-nums">{formatUnits(standing.score)}</dd>
            </dl>
          )}
        </div>
      </div>
      {standing === null ? null : (
        <Link
          to={leaderboardStationPath(stationId)}
          className={`${stationButtonClassName} text-center no-underline`}
        >
          <Trans>View on leaderboard</Trans>
        </Link>
      )}
    </>
  )
}

function Presence({
  profile: { is_online: isOnline, last_seen_at: lastSeenAt },
}: {
  profile: StationProfileResponse
}) {
  const nowMs = useNowMs(!isOnline, 60_000)
  return (
    <p className="m-0 flex items-center gap-2">
      <span
        aria-hidden="true"
        className={`size-2 rounded-full ${isOnline ? 'bg-emerald-400 shadow-[0_0_8px_1px_rgb(52_211_153/0.6)]' : 'bg-slate-500'}`}
      />
      {isOnline ? (
        <span className="text-emerald-200">
          <Trans>Online</Trans>
        </span>
      ) : lastSeenAt === null ? (
        t`Never online`
      ) : (
        t`Last online ${formatTimeAgo(Date.parse(lastSeenAt), nowMs)}`
      )}
    </p>
  )
}
