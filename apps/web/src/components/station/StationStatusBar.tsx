import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { stationBuildingPath } from '../../features/station/stationLinks'
import type { StationStatusRow } from '../../types/app'
import { UiIcon, type UiIconName } from '../icons/UiIcon'
import {
  factorySpeedText,
  stationGauges,
  type GaugeTone,
  type StationGauge,
} from './stationStatusModel'

const toneClassNames: Record<GaugeTone, { fill: string; text: string }> = {
  ok: {
    fill: 'bg-gradient-to-r from-sky-600 to-sky-300 shadow-[0_0_10px_rgb(91_224_230/0.55)]',
    text: 'text-slate-200',
  },
  warning: {
    fill: 'bg-gradient-to-r from-amber-600 to-amber-300 shadow-[0_0_10px_rgb(242_182_94/0.6)]',
    text: 'text-amber-200',
  },
  alert: {
    fill: 'bg-gradient-to-r from-rose-600 to-rose-300 shadow-[0_0_12px_rgb(242_119_122/0.7)] animate-breathe',
    text: 'text-rose-200',
  },
}

const gaugeIcons: Record<StationGauge['name'], UiIconName> = {
  Power: 'bolt',
  Heat: 'heat',
  Storage: 'storage',
}

const gaugeTargets: Record<StationGauge['name'], { buildingType: string; label: string }> = {
  Power: { buildingType: 'fusion_reactor', label: 'Open the fusion reactor' },
  Heat: { buildingType: 'radiators', label: 'Open the radiators' },
  Storage: { buildingType: 'storage', label: 'Open the storage' },
}

type StationStatusBarProps = {
  status: StationStatusRow | null
}

/** Renders nothing before the first snapshot. */
export function StationStatusBar({ status }: StationStatusBarProps) {
  if (status === null) {
    return null
  }

  return (
    <section
      aria-label="Station constraints"
      className="grid w-full grid-cols-3 gap-x-3 gap-y-1 text-xs text-slate-200 min-[35rem]:w-auto min-[35rem]:flex-1 lg:gap-x-6"
    >
      {stationGauges(status).map((gauge) => (
        <GaugeLink
          key={gauge.name}
          target={gaugeTargets[gauge.name]}
          note={gauge.name === 'Heat' ? <FactorySpeedNote status={status} /> : null}
        >
          <StatusGauge gauge={gauge} />
        </GaugeLink>
      ))}
      {status.lifeSupportDry ? (
        <p role="alert" className="col-span-full m-0 text-rose-200">
          Life support is dry: bring water.
        </p>
      ) : null}
      {status.storage.overCapacity ? (
        <p role="alert" className="col-span-full m-0 text-rose-200">
          Storage over capacity: factories wait and no rig launches.
        </p>
      ) : null}
    </section>
  )
}

/**
 * Opens the panel of the building that the gauge is about, from any page. The link lies over the
 * gauge and not around it, so the gauge keeps its own role and value for assistive technology.
 */
function GaugeLink({
  target,
  note,
  children,
}: {
  target: { buildingType: string; label: string }
  /** Drawn over the gauge. */
  note: ReactNode
  children: ReactNode
}) {
  return (
    <div className="group relative min-w-0">
      {children}
      <Link
        to={stationBuildingPath(target.buildingType)}
        aria-label={target.label}
        className="absolute -inset-x-1 -inset-y-2 rounded-lg transition-colors hover:bg-slate-400/10"
      />
      {note}
    </div>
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

/** The figures stand over the bar. The name shows where the gauge is wide enough for both. */
function StatusGauge({ gauge }: { gauge: StationGauge }) {
  const tone = toneClassNames[gauge.tone]
  const percent = Math.round(gauge.fill * 100)
  return (
    <div className="@container grid min-w-0 gap-1">
      <p className="m-0 flex items-center gap-1.5 whitespace-nowrap">
        <UiIcon name={gaugeIcons[gauge.name]} className="size-3.5 shrink-0 text-slate-400" />
        <span className="hidden font-medium text-slate-100 @min-[10rem]:inline">{gauge.name}</span>
        <span
          title={gauge.text}
          className={`bw-figure ml-auto truncate text-[11px] @min-[10rem]:text-xs ${tone.text}`}
        >
          {gauge.shortText}
        </span>
      </p>
      <div
        role="meter"
        aria-label={gauge.name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={gauge.text}
        className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/80 shadow-[inset_0_1px_2px_rgb(0_0_0/0.5)]"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-700 ease-out-soft ${tone.fill}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  )
}
