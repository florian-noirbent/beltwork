import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { CSSProperties } from 'react'
import { useCatalog } from '../../features/catalog/useCatalog'
import { formatDurationMs, formatUnits } from '../market/marketFormat'
import type { CoursePreview } from './coursePreview'

/** Beside the pointer while the player drags the station. `preview` is `null` over the station itself. */
export function CoursePreviewLabel({
  preview,
  isDrifting,
  style,
}: {
  preview: CoursePreview | null
  isDrifting: boolean
  style: CSSProperties | undefined
}) {
  const { resources } = useCatalog()
  return (
    <div
      role="status"
      className="bw-glass pointer-events-none absolute z-20 rounded-xl px-3 py-2 text-xs text-slate-100"
      style={style}
    >
      {preview === null ? (
        <p className="m-0 font-semibold text-sky-100">
          {isDrifting ? t`Drop here to park` : t`Drag to where the station should drift`}
        </p>
      ) : (
        <>
          <p className="m-0 font-semibold text-sky-100">
            <Trans>
              {formatUnits(preview.distanceUnits)} units in {formatDurationMs(preview.durationMs)}
            </Trans>
          </p>
          {preview.supplies.map(({ resourceKey, neededUnits, storedUnits }) => (
            <p
              key={resourceKey}
              className={`m-0 ${neededUnits > storedUnits ? 'text-amber-200' : ''}`}
            >
              <Trans>
                {resources.name(resourceKey)}: {formatUnits(neededUnits)} needed,{' '}
                {formatUnits(storedUnits)} stored
              </Trans>
            </p>
          ))}
          {preview.hubFlight === null ? null : (
            <p className="m-0">
              <Trans>
                To {preview.hubFlight.hubName}: {formatDurationMs(preview.hubFlight.now)} →{' '}
                {formatDurationMs(preview.hubFlight.then)}
              </Trans>
            </p>
          )}
          {preview.neighbours === null ? null : (
            <p className="m-0">
              <Trans>
                Stations in range: {preview.neighbours.now} → {preview.neighbours.then}
              </Trans>
            </p>
          )}
        </>
      )}
    </div>
  )
}
