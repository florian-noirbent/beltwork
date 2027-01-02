import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  journalBannerIcon,
  journalBannerTagline,
  journalBannerTheme,
} from '../../features/journal/journalBannerPresentation'
import { journalEventTypeLabel } from '../../features/journal/journalEventTypes'
import { useJournalNotifications } from '../../features/journal/useJournalNotifications'
import { useLeaveGhost } from '../../hooks/useLeaveGhost'
import type { JournalBannerNotification } from '../../types/app'
import { UiIcon } from '../icons/UiIcon'
import { firstBanners, nextBanners } from './bannerQueue'

/** The new entries of the journal, under the top bar, so that its credits and gauges show. */
export function JournalBanners() {
  const { notifications, dismissNotification } = useJournalNotifications()
  const [banners, setBanners] = useState(() => nextBanners(firstBanners, notifications))
  if (banners.notifications !== notifications) {
    setBanners(nextBanners(banners, notifications))
  }
  const { shown, hiddenCount } = banners

  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute inset-x-3 top-2 flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:w-[26rem]"
    >
      {shown.map((notification) => (
        <Banner
          key={notification.id}
          notification={notification}
          onDismiss={() => dismissNotification(notification.id)}
        />
      ))}
      {hiddenCount > 0 ? (
        <Link
          to="/journal"
          key={hiddenCount}
          className="pointer-events-auto animate-notice-in rounded-full border border-slate-300/20 bg-slate-950/90 px-3 py-1 text-xs text-slate-200 transition hover:border-sky-300/40 hover:text-sky-100"
        >
          <Trans>{hiddenCount} more in the journal</Trans>
        </Link>
      ) : null}
    </div>
  )
}

function leave(ghost: HTMLElement): Animation {
  return ghost.animate(
    { opacity: [1, 0], translate: ['0', '40px'] },
    { duration: 260, easing: 'ease-in', fill: 'forwards' },
  )
}

type BannerProps = {
  notification: JournalBannerNotification
  onDismiss: () => void
}

function Banner({ notification, onDismiss }: BannerProps) {
  const ref = useLeaveGhost<HTMLDivElement>({ zIndex: 50, leave })
  const theme = journalBannerTheme(notification.importance)
  return (
    <div
      ref={ref}
      role="group"
      aria-label={t`Completion banner`}
      className={`pointer-events-auto w-full overflow-hidden rounded-2xl border ${theme.card} shadow-[0_24px_50px_rgba(0,0,0,0.4)] animate-banner-in backdrop-blur-xl`}
    >
      <div className="flex gap-3 px-4 py-3">
        <div
          className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border ${theme.badge}`}
        >
          <UiIcon name={journalBannerIcon(notification.eventType)} className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full border px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.18em] ${theme.badge}`}
            >
              {journalEventTypeLabel(notification.eventType)}
            </span>
            <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400 max-sm:sr-only">
              {journalBannerTagline(notification.importance)}
            </span>
          </div>
          <p className="mt-2 text-sm leading-6 text-slate-100">{notification.description}</p>
        </div>
        <button
          type="button"
          aria-label={t`Dismiss notification: ${notification.description}`}
          onClick={onDismiss}
          className="h-fit shrink-0 rounded-full border border-slate-300/12 bg-slate-950/35 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-slate-800/60"
        >
          <Trans>Dismiss</Trans>
        </button>
      </div>
    </div>
  )
}
