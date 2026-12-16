import type { StationStatusRow } from '../../types/app'
import {
  factorySpeedText,
  stationGauges,
  type GaugeTone,
  type StationGauge,
} from './stationStatusModel'

/** Tailwind classes of a gauge's fill and of its figures, by tone. */
const toneClassNames: Record<GaugeTone, { fill: string; text: string }> = {
  ok: { fill: 'bg-sky-400', text: 'text-slate-200' },
  warning: { fill: 'bg-amber-400', text: 'text-amber-200' },
  alert: { fill: 'bg-red-400', text: 'text-red-200' },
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
      className="mb-3 grid gap-2 rounded-md border border-slate-300/20 bg-slate-950/70 px-4 py-3 text-xs text-slate-200 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto] sm:items-center"
    >
      {stationGauges(status).map((gauge) => (
        <StatusGauge key={gauge.name} gauge={gauge} />
      ))}
      <div className="grid gap-0.5">
        <p
          className={`m-0 ${status.slowdownReason === null ? 'text-slate-200' : 'text-amber-200'}`}
        >
          {factorySpeedText(status)}
        </p>
        {status.lifeSupportDry ? (
          <p role="alert" className="m-0 text-red-200">
            Life support is dry: bring water.
          </p>
        ) : null}
        {status.storage.overCapacity ? (
          <p role="alert" className="m-0 text-red-200">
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
      <p className="m-0 flex justify-between gap-2">
        <span className="font-medium text-slate-100">{gauge.name}</span>
        <span className={tone.text}>{gauge.text}</span>
      </p>
      <div
        role="meter"
        aria-label={gauge.name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={gauge.text}
        className="h-2 w-full overflow-hidden rounded bg-slate-800"
      >
        <div className={`h-full ${tone.fill}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
