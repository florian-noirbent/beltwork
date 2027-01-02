import { stationGauges, type StationGauge } from '../../../../components/station/stationStatusModel'
import { StatusGauge } from '../../../../components/station/StatusGauge'
import type { StationStatusRow } from '../../../../types/app'

type PanelGaugeProps = {
  status: StationStatusRow
  gaugeId: StationGauge['id']
  /** What the gauge alone does not say. */
  note?: string | null
  isNoteWarning?: boolean
}

/** The gauge of the status bar that the building acts on. */
export function PanelGauge({
  status,
  gaugeId,
  note = null,
  isNoteWarning = true,
}: PanelGaugeProps) {
  return (
    <div className="grid gap-1.5 text-xs text-slate-200">
      {stationGauges(status)
        .filter((gauge) => gauge.id === gaugeId)
        .map((gauge) => (
          <StatusGauge key={gauge.id} gauge={gauge} />
        ))}
      {note === null ? null : (
        <p className={`m-0 ${isNoteWarning ? 'text-amber-200' : 'text-slate-300'}`}>{note}</p>
      )}
    </div>
  )
}
