import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { stationBuildingPath } from '../../features/station/stationLinks'
import type { StationStatusRow } from '../../types/app'
import { factorySpeedText, stationGauges } from './stationStatusModel'
import { StatusGauge } from './StatusGauge'

/**
 * A link or button lies over its gauge and not around it, so the gauge keeps its own role and value
 * for assistive technology.
 */
const gaugeOverlayClassName =
  'absolute -inset-x-1 -inset-y-2 rounded-lg transition-colors hover:bg-slate-400/10'

type StationStatusBarProps = {
  status: StationStatusRow | null
  onOpenStorage: () => void
}

/**
 * Each gauge opens the building it is about: the storage over the current page, the others on the
 * station page. Renders nothing before the first snapshot.
 */
export function StationStatusBar({ status, onOpenStorage }: StationStatusBarProps) {
  if (status === null) {
    return null
  }

  return (
    <section
      aria-label={t`Station constraints`}
      className="grid w-full grid-cols-3 gap-x-3 gap-y-1 text-xs text-slate-200 min-[35rem]:w-auto min-[35rem]:flex-1 lg:gap-x-6"
    >
      {stationGauges(status).map((gauge) => (
        <div key={gauge.id} className="group relative min-w-0">
          <StatusGauge gauge={gauge} />
          {gauge.id === 'storage' ? (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-label={t`Open the storage`}
              onClick={onOpenStorage}
              className={`${gaugeOverlayClassName} cursor-pointer`}
            />
          ) : gauge.id === 'heat' ? (
            <>
              <Link
                to={stationBuildingPath('radiators')}
                aria-label={t`Open the radiators`}
                className={gaugeOverlayClassName}
              />
              <FactorySpeedNote status={status} />
            </>
          ) : (
            <Link
              to={stationBuildingPath('fusion_reactor')}
              aria-label={t`Open the fusion reactor`}
              className={gaugeOverlayClassName}
            />
          )}
        </div>
      ))}
      {status.lifeSupportDry ? (
        <p role="alert" className="col-span-full m-0 text-rose-200">
          <Trans>Life support is dry: bring water.</Trans>
        </p>
      ) : null}
      {status.storage.overCapacity ? (
        <p role="alert" className="col-span-full m-0 text-rose-200">
          <Trans>Storage over capacity: factories wait and no rig launches.</Trans>
        </p>
      ) : null}
    </section>
  )
}

/**
 * The speed of the factories, in a tooltip under a mouse or with the keyboard focus: the radiators'
 * panel, which a tap opens, says it too. While the factories are slowed, whatever the reason, a dot
 * marks the gauge.
 */
function FactorySpeedNote({ status }: { status: StationStatusRow }) {
  const isSlowed = status.slowdownReason !== null
  return (
    <>
      {isSlowed ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-0.5 left-2.5 size-1.5 animate-breathe rounded-full bg-amber-300"
        />
      ) : null}
      <p
        role="tooltip"
        className={`pointer-events-none invisible absolute top-full left-1/2 z-10 m-0 mt-2.5 w-max max-w-[80vw] -translate-x-1/2 rounded-lg border bg-slate-950/95 px-2.5 py-1.5 shadow-xl group-hover:visible group-has-focus-visible:visible ${isSlowed ? 'border-amber-300/40 text-amber-200' : 'border-emerald-300/30 text-emerald-200'}`}
      >
        {factorySpeedText(status)}
      </p>
    </>
  )
}
