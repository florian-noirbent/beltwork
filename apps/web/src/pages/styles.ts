/** The glass card of every section (`.bw-glass` in `index.css`), which rises in when it mounts. */
export const stationCardClassName = 'bw-glass animate-rise-in overflow-hidden rounded-2xl'

export const stationSectionTitleClassName =
  'mb-3 font-display text-lg font-medium tracking-tight text-slate-50'

export const stationLabelClassName = 'text-sm text-slate-300'

export const stationFieldClassName =
  'mb-1 rounded-lg border border-slate-400/25 bg-slate-950/70 px-3 py-2 text-slate-100 shadow-[inset_0_1px_2px_rgb(0_0_0/0.4)] transition-colors duration-200 placeholder:text-slate-500 hover:border-slate-400/40 focus:border-sky-400/70 focus:outline-none'

/**
 * The primary button: a cyan signal gradient that lifts on hover and settles on press. Disabled
 * buttons keep their own `disabled:` classes where they have them.
 */
export const stationButtonClassName =
  'cursor-pointer rounded-lg border border-sky-300/40 bg-gradient-to-b from-sky-700 to-sky-900 px-3 py-2 text-sm font-medium text-sky-50 shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_6px_16px_-8px_rgb(46_197_205/0.7)] transition duration-200 ease-out hover:-translate-y-px hover:brightness-110 hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_10px_22px_-8px_rgb(46_197_205/0.8)] active:translate-y-0 active:brightness-95 disabled:translate-y-0 disabled:shadow-none'

/** A quieter button for secondary actions: a hairline rim on glass. */
export const stationSecondaryButtonClassName =
  'cursor-pointer rounded-lg border border-slate-300/14 bg-slate-800/50 px-3 py-2 text-sm text-slate-100 transition duration-200 ease-out hover:border-slate-300/20 hover:bg-slate-700/60 active:bg-slate-800/80 disabled:cursor-not-allowed disabled:opacity-50'

export const stationListRowClassName =
  'flex items-center justify-between gap-3 border-b border-slate-400/12 pb-1'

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
  'relative isolate min-h-64 flex-1 overflow-hidden rounded-2xl border border-slate-300/14 bg-ink-void shadow-[inset_0_0_0_1px_rgb(255_255_255/0.02),0_24px_60px_-30px_rgb(0_0_0/0.9)]'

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
