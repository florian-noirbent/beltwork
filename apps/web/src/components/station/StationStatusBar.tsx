import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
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
      {stationGauges(status).map((gauge) =>
        gauge.name === 'Heat' ? (
          <FactorySpeedTooltip key={gauge.name} status={status}>
            <StatusGauge gauge={gauge} />
          </FactorySpeedTooltip>
        ) : (
          <StatusGauge key={gauge.name} gauge={gauge} />
        ),
      )}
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
 * Shows the speed of the factories in a tooltip under the heat gauge: on a tap, and also under a
 * mouse or with the keyboard focus. While the factories are slowed, whatever the reason, a dot marks
 * the gauge. The button lies over the gauge and not around it, since a button hides the roles of its
 * content from assistive technology.
 */
function FactorySpeedTooltip({
  status,
  children,
}: {
  status: StationStatusRow
  children: ReactNode
}) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const tooltipId = useId()
  const isSlowed = status.slowdownReason !== null

  // Not `onBlur`: Safari on a phone does not focus a button that is tapped.
  useEffect(() => {
    if (!isOpen) {
      return
    }
    function closeOutside(event: PointerEvent) {
      if (!(event.target instanceof Node && containerRef.current?.contains(event.target))) {
        setIsOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [isOpen])

  return (
    <div ref={containerRef} className="group relative min-w-0">
      {children}
      {isSlowed ? (
        <span
          aria-hidden="true"
          className="absolute -top-0.5 left-2.5 size-1.5 animate-breathe rounded-full bg-amber-300"
        />
      ) : null}
      <button
        type="button"
        aria-label="Factory speed"
        aria-describedby={tooltipId}
        onClick={() => setIsOpen((wasOpen) => !wasOpen)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setIsOpen(false)
          }
        }}
        className="peer absolute -inset-x-1 -inset-y-2 cursor-pointer rounded-lg"
      />
      <p
        id={tooltipId}
        role="tooltip"
        className={`pointer-events-none absolute top-full left-1/2 z-10 m-0 mt-2.5 w-max max-w-[80vw] -translate-x-1/2 rounded-lg border bg-slate-950/95 px-2.5 py-1.5 shadow-xl group-hover:visible peer-focus-visible:visible ${isSlowed ? 'border-amber-300/40 text-amber-200' : 'border-emerald-300/30 text-emerald-200'} ${isOpen ? 'visible' : 'invisible'}`}
      >
        {factorySpeedText(status)}
      </p>
    </div>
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
