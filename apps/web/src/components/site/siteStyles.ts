import {
  stationButtonClassName,
  stationFieldClassName,
  stationSecondaryButtonClassName,
} from '../styles'

/** The width of the header, the footer and the sections of the landing page. */
export const siteContentClassName = 'mx-auto max-w-[88rem] px-5 md:px-10'

export const siteLinkClassName =
  'text-sky-200 underline decoration-sky-200/50 underline-offset-4 transition-colors hover:text-sky-100 hover:decoration-sky-100'

/**
 * Plain elements of a text, so that the pages hold no class names. A long word or address wraps in a
 * table cell, so a table never makes a phone scroll sideways.
 */
export const siteProseClassName = [
  'text-[1.0625rem] leading-[1.75] text-slate-200',
  '[&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6',
  '[&_li]:my-1.5 [&_li]:pl-1 [&_li]:marker:text-slate-400',
  '[&_a]:text-sky-200 [&_a]:underline [&_a]:decoration-sky-200/50 [&_a]:underline-offset-4 [&_a:hover]:text-sky-100 [&_a:hover]:decoration-sky-100',
  '[&_strong]:font-semibold [&_strong]:text-slate-50',
  '[&_h3]:mt-8 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-medium [&_h3]:text-slate-50',
  '[&_dl]:my-4 [&_dt]:mt-4 [&_dt]:font-medium [&_dt]:text-slate-50 [&_dd]:m-0 [&_dd]:text-slate-300',
  '[&_table]:my-5 [&_table]:w-full [&_table]:border-collapse [&_table]:text-left [&_table]:text-base [&_table]:leading-relaxed',
  '[&_th]:border-b [&_th]:border-slate-300/25 [&_th]:py-2.5 [&_th]:pr-4 [&_th]:align-top [&_th]:font-medium [&_th]:text-slate-50',
  '[&_td]:border-b [&_td]:border-slate-300/10 [&_td]:py-2.5 [&_td]:pr-4 [&_td]:align-top [&_td]:wrap-anywhere',
].join(' ')

/** At least 44 px high for a finger, and 16 px text, below which iOS zooms into the field. */
export const siteFieldClassName = `${stationFieldClassName} min-h-11 w-full text-base`

export const siteButtonClassName = `${stationButtonClassName} inline-flex min-h-11 items-center justify-center px-5 text-base disabled:cursor-not-allowed disabled:opacity-60`

export const siteSecondaryButtonClassName = `${stationSecondaryButtonClassName} inline-flex min-h-11 items-center justify-center px-5 text-base`
