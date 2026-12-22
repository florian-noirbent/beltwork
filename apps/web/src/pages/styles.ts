export const stationCardClassName =
  'overflow-hidden rounded-2xl border border-slate-300/30 bg-slate-900/45 shadow-xl backdrop-blur-md'

export const stationSectionTitleClassName = 'mb-3 text-lg text-sky-100'

export const stationLabelClassName = 'text-sm text-slate-300'

export const stationFieldClassName =
  'mb-1 rounded-md border border-slate-400/45 bg-slate-950/60 px-3 py-2 text-slate-100'

export const stationButtonClassName =
  'cursor-pointer rounded-md border border-teal-300/70 bg-gradient-to-br from-teal-700 to-cyan-800 px-3 py-2 text-teal-50 transition hover:brightness-110'

export const stationListRowClassName =
  'flex items-center justify-between gap-3 border-b border-slate-400/20 pb-1'

export const stationSectionWrapperClassName = `${stationCardClassName} grid min-w-0 gap-2 p-4`

/**
 * The section of a canvas page (the station and the map). It grows to fill what the shell's
 * content slot leaves below the credits and the station status bar, so the shell stays visible
 * on every page. It is not `fixed`: a fixed section with a z-index painted over the shell's credits
 * and status bar. `isolate` keeps the z-indexes of the page's overlays, tooltip and side panel
 * inside the section, so they never compete with the shell's drawer and banners. On a short window (a
 * phone in landscape) it keeps a usable height, and the window scrolls instead.
 */
export const canvasPageClassName =
  'relative isolate min-h-64 flex-1 overflow-hidden rounded-md border border-slate-300/20 bg-slate-950'

/**
 * The element inside a canvas page that `useCanvasCamera` measures and that holds the canvas and
 * its overlays. It is absolutely placed over the whole section, so its size is the section's and
 * never depends on the size of the canvas drawn in it.
 */
export const canvasViewportClassName = 'absolute inset-0 overflow-hidden'

/**
 * The chips over a canvas (counts, zoom, selection, alerts and the keyboard list), in the top left
 * corner of the canvas page.
 */
export const canvasOverlayClassName =
  'pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap gap-2'
