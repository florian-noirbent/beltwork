import { useState } from 'react'
import type { StationStatusRow } from '../../types/app'

type Trouble = 'storage' | 'water' | 'power'

function troublesOf({ storage, lifeSupportDry, power }: StationStatusRow): readonly Trouble[] {
  return [
    ...(storage.overCapacity ? (['storage'] as const) : []),
    ...(lifeSupportDry ? (['water'] as const) : []),
    ...(power.factorPermille < 1_000 ? (['power'] as const) : []),
  ]
}

/**
 * The edge of the scene glows once when a trouble of the station starts: amber when the power falls
 * short, red when the storage is over capacity or life support is dry. The status bar says it in words
 * for as long as it lasts.
 */
export function SceneAlertGlow({ status }: { status: StationStatusRow }) {
  const troubles = troublesOf(status)
  const key = troubles.join()
  const [shown, setShown] = useState({ key, troubles, count: 0, isRed: false })
  if (shown.key !== key) {
    const started = troubles.filter((trouble) => !shown.troubles.includes(trouble))
    setShown({
      key,
      troubles,
      count: shown.count + (started.length > 0 ? 1 : 0),
      isRed: started.length > 0 ? started.some((trouble) => trouble !== 'power') : shown.isRed,
    })
  }
  return shown.count === 0 ? null : (
    <div
      key={shown.count}
      aria-hidden="true"
      data-testid="scene-alert-glow"
      className={`pointer-events-none absolute inset-0 z-10 animate-edge-glow rounded-[inherit] opacity-0 ${shown.isRed ? 'shadow-[inset_0_0_70px_12px_rgb(242_119_122/0.75)]' : 'shadow-[inset_0_0_70px_12px_rgb(242_182_94/0.7)]'}`}
    />
  )
}
