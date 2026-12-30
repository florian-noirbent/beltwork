import { useState } from 'react'
import { UiIcon, type UiIconName } from '../icons/UiIcon'
import type { GaugeTone, StationGauge } from './stationStatusModel'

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

const toneRanks: Record<GaugeTone, number> = { ok: 0, warning: 1, alert: 2 }

const gaugeIcons: Record<StationGauge['name'], UiIconName> = {
  Power: 'bolt',
  Heat: 'heat',
  Storage: 'storage',
}

/**
 * One gauge of the status bar, which the panel of its building shows too. The figures stand over the
 * bar. The name shows where the gauge is wide enough for both. The part that was gained or lost flashes,
 * and the gauge pulses once when it turns amber or red.
 */
export function StatusGauge({ gauge }: { gauge: StationGauge }) {
  const tone = toneClassNames[gauge.tone]
  const percent = Math.round(gauge.fill * 100)
  const [shown, setShown] = useState({
    percent,
    tone: gauge.tone,
    fromPercent: percent,
    changeCount: 0,
    alertCount: 0,
  })
  if (shown.percent !== percent || shown.tone !== gauge.tone) {
    const isWorse = toneRanks[gauge.tone] > toneRanks[shown.tone]
    setShown({
      percent,
      tone: gauge.tone,
      fromPercent: shown.percent,
      changeCount: shown.changeCount + (shown.percent === percent ? 0 : 1),
      alertCount: shown.alertCount + (isWorse ? 1 : 0),
    })
  }
  return (
    <div
      key={shown.alertCount}
      className={`@container grid min-w-0 gap-1 ${shown.alertCount > 0 ? 'animate-gauge-alert' : ''}`}
    >
      <p className="m-0 flex items-center gap-1.5 whitespace-nowrap">
        <span data-effect-target={gauge.name === 'Storage' ? 'storage' : undefined}>
          <UiIcon name={gaugeIcons[gauge.name]} className="size-3.5 text-slate-400" />
        </span>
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
        className="relative h-1.5 w-full overflow-hidden rounded-full bg-slate-800/80 shadow-[inset_0_1px_2px_rgb(0_0_0/0.5)]"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-700 ease-out-soft ${tone.fill}`}
          style={{ width: `${percent}%` }}
        />
        {shown.changeCount > 0 ? (
          <div
            key={shown.changeCount}
            className="absolute inset-y-0 animate-gauge-change bg-slate-50"
            style={{
              left: `${Math.min(shown.fromPercent, percent)}%`,
              width: `${Math.abs(percent - shown.fromPercent)}%`,
            }}
          />
        ) : null}
      </div>
    </div>
  )
}
