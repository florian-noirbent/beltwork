import type { StationStatusRow } from '../../types/app'
import { UiIcon, type UiIconName } from '../icons/UiIcon'
import {
  factorySpeedText,
  stationGauges,
  type GaugeTone,
  type StationGauge,
} from './stationStatusModel'

/** Tailwind classes of a gauge's fill and of its figures, by tone. */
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

/** The icon of each gauge, by its name. */
const gaugeIcons: Record<string, UiIconName> = {
  Power: 'bolt',
  Heat: 'heat',
  Storage: 'storage',
}

type StationStatusBarProps = {
  /** The status of the last station snapshot, or `null` before the first one. */
  status: StationStatusRow | null
}

/**
 * The station status bar of every station page (roadmap item `P4-06`): the power, heat and storage
 * gauges, the speed of the factories with the reason they are slowed, and the warnings that need
 * the player (dry life support, storage over capacity). It renders nothing before the first
 * snapshot.
 */
export function StationStatusBar({ status }: StationStatusBarProps) {
  if (status === null) {
    return null
  }

  return (
    <section
      aria-label="Station constraints"
      className="bw-glass mb-3 grid gap-x-5 gap-y-2 rounded-2xl px-4 py-3 text-xs text-slate-200 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto] sm:items-center"
    >
      {stationGauges(status).map((gauge) => (
        <StatusGauge key={gauge.name} gauge={gauge} />
      ))}
      <div className="grid gap-0.5">
        <p
          className={`m-0 justify-self-start rounded-full px-2.5 py-1 ${status.slowdownReason === null ? 'bg-emerald-400/8 text-emerald-200' : 'bg-amber-400/12 text-amber-200 ring-1 ring-amber-300/25'}`}
        >
          {factorySpeedText(status)}
        </p>
        {status.lifeSupportDry ? (
          <p role="alert" className="m-0 text-rose-200">
            Life support is dry: bring water.
          </p>
        ) : null}
        {status.storage.overCapacity ? (
          <p role="alert" className="m-0 text-rose-200">
            Storage over capacity: factories wait and no rig launches.
          </p>
        ) : null}
      </div>
    </section>
  )
}

/** One gauge: its name, its figures, and a bar filled to the share of its limit in use. */
function StatusGauge({ gauge }: { gauge: StationGauge }) {
  const tone = toneClassNames[gauge.tone]
  const percent = Math.round(gauge.fill * 100)
  return (
    <div className="grid gap-1">
      <p className="m-0 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-slate-100">
          {gaugeIcons[gauge.name] ? (
            <UiIcon name={gaugeIcons[gauge.name]} className="size-3.5 text-slate-400" />
          ) : null}
          {gauge.name}
        </span>
        <span className={`bw-figure ${tone.text}`}>{gauge.text}</span>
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
