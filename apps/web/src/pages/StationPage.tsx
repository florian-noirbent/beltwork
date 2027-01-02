import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Route, Routes } from 'react-router-dom'
import { StationHomePage } from './station/StationHomePage'

function StationRouteNotFound() {
  return (
    <section
      aria-label={t`Station page not found`}
      className="m-4 rounded-xl border border-slate-300/14 bg-slate-950/70 p-4 text-sm text-slate-200"
    >
      <h2 className="m-0 text-lg text-sky-100">
        <Trans>Station page not found</Trans>
      </h2>
      <p className="mb-0 mt-2">
        <Trans>The requested station section does not exist.</Trans>
      </p>
    </section>
  )
}

export function StationPage() {
  return (
    <div className="min-h-0 flex-1 flex flex-col overflow-hidden">
      <Routes>
        <Route index element={<StationHomePage />} />
        <Route path="*" element={<StationRouteNotFound />} />
      </Routes>
    </div>
  )
}
