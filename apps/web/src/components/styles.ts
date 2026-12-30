/** The glass card of every section (`.bw-glass` in `index.css`), which rises in when it mounts. */
export const stationCardClassName = 'bw-glass animate-rise-in overflow-hidden rounded-2xl'

export const stationTitleClassName = 'font-display text-lg font-medium tracking-tight text-slate-50'

export const stationSectionTitleClassName = `mb-3 ${stationTitleClassName}`

export const stationLabelClassName = 'text-sm text-slate-300'

export const stationFieldClassName =
  'mb-1 rounded-lg border border-slate-400/25 bg-slate-950/70 px-3 py-2 text-slate-100 shadow-[inset_0_1px_2px_rgb(0_0_0/0.4)] transition-colors duration-200 placeholder:text-slate-500 hover:border-slate-400/40 focus:border-sky-400/70 focus:outline-none'

export const stationButtonClassName =
  'bw-sheen cursor-pointer rounded-lg border border-sky-300/40 bg-gradient-to-b from-sky-700 to-sky-900 px-3 py-2 text-sm font-medium text-sky-50 shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_6px_16px_-8px_rgb(46_197_205/0.7)] transition duration-200 ease-out hover:-translate-y-px hover:brightness-110 hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_10px_22px_-8px_rgb(46_197_205/0.8)] active:translate-y-0 active:brightness-95 disabled:translate-y-0 disabled:shadow-none'

export const stationSecondaryButtonClassName =
  'cursor-pointer rounded-lg border border-slate-300/14 bg-slate-800/50 px-3 py-2 text-sm text-slate-100 transition duration-200 ease-out hover:border-slate-300/20 hover:bg-slate-700/60 active:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-50'

/** The same button for an action that costs something, such as a cancel. */
export const stationWarningButtonClassName =
  'cursor-pointer rounded-lg border border-amber-300/40 bg-slate-800/50 px-3 py-2 text-sm text-amber-100 transition duration-200 ease-out hover:bg-slate-700/60 active:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-50'

/** For an action inside a row or a line. */
export const stationSmallButtonClassName =
  'cursor-pointer rounded border border-slate-300/18 px-2 py-0.5 text-xs text-slate-100 transition hover:bg-slate-700/40 disabled:cursor-not-allowed disabled:opacity-50'

export const stationSectionWrapperClassName = `${stationCardClassName} grid min-w-0 gap-2 p-4`

/**
 * The section of a canvas page (the station and the map).
 *
 * It is not `fixed`: a fixed section with a z-index painted over the shell's credits and status
 * bar. `isolate` keeps the z-indexes of the page's overlays inside the section, so they never
 * compete with the shell's drawer and banners. On a short window it keeps a usable height, and the
 * window scrolls instead.
 */
export const canvasPageClassName =
  'relative isolate min-h-32 flex-1 overflow-hidden rounded-2xl border border-slate-300/14 bg-ink-void shadow-[inset_0_0_0_1px_rgb(255_255_255/0.02),0_24px_60px_-30px_rgb(0_0_0/0.9)]'

/**
 * The element that `useCanvasCamera` measures. It is absolutely placed over the whole section, so
 * its size never depends on the size of the canvas drawn in it.
 */
export const canvasViewportClassName = 'absolute inset-0 overflow-hidden'

/** The chips over a canvas (selection, alerts and the keyboard list). */
export const canvasOverlayClassName =
  'pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-start gap-2'
