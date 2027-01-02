import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { useScrollToStart } from '../../hooks/useScrollToStart'
import { siteProseClassName } from './siteStyles'

type SitePageProps = {
  /** Also the name of the browser tab. */
  title: string
  intro?: ReactNode
  /** Such as "28 December 2026". */
  updatedOn?: string
  children: ReactNode
}

/** The content of a page of the site: a column of about 70 characters inside `SiteLayout`. */
export function SitePage({ title, intro, updatedOn, children }: SitePageProps) {
  useDocumentTitle(title)
  useScrollToStart()

  return (
    <article className="mx-auto w-full max-w-[38rem]">
      <h1 className="m-0 text-3xl leading-[1.15] font-semibold text-balance text-slate-50 md:text-[2.5rem]">
        {title}
      </h1>
      {updatedOn === undefined ? null : (
        <p className="mt-3 mb-0 text-sm text-slate-300">
          <Trans>Last updated on {updatedOn}</Trans>
        </p>
      )}
      {intro === undefined ? null : (
        <div className="mt-4 text-lg leading-relaxed text-pretty text-slate-300">{intro}</div>
      )}
      <div className="mt-8">{children}</div>
    </article>
  )
}

type SiteSectionProps = {
  title: string
  /** The target of a link such as `/help#credits`. */
  id?: string
  children: ReactNode
}

/** A titled part of a text. It styles the plain elements inside it. */
export function SiteSection({ title, id, children }: SiteSectionProps) {
  return (
    <section id={id} className="mt-10 scroll-mt-6 first:mt-0">
      <h2 className="m-0 text-2xl leading-snug font-medium text-slate-50">{title}</h2>
      <div className={siteProseClassName}>{children}</div>
    </section>
  )
}
