import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { useAuthSession } from '../../features/auth/useAuthSession'
import { readSeenTier, saveSeenTier } from '../../features/station/seenTier'
import { getStationIconPath } from '../../features/station/iconPaths'
import { useStation } from '../../features/station/useStation'
import { useIsPageVisible } from '../../hooks/useIsPageVisible'
import { BigMoment } from '../effects/BigMoment'
import { stationButtonClassName } from '../styles'

/** The station has grown to its next tier. This is where the player learns the name of the tier. */
export function TierScene() {
  const { profile } = useAuthSession()
  const { playerStation } = useStation()
  const isPageVisible = useIsPageVisible()
  const [seenTier, setSeenTier] = useState(() => readSeenTier(profile.id))
  const [isOpen, setIsOpen] = useState(false)
  const tier = playerStation?.tier

  useEffect(() => {
    if (seenTier !== null) {
      saveSeenTier(profile.id, seenTier)
    }
  }, [profile.id, seenTier])

  if (tier === undefined) {
    return null
  }
  if (seenTier === null) {
    // A browser that does not know the player: the tier they have is old news.
    setSeenTier(tier.tier)
    return null
  }
  if (tier.tier <= seenTier) {
    return null
  }
  if (!isOpen) {
    if (!isPageVisible) {
      return null
    }
    const seenElsewhere = readSeenTier(profile.id)
    if (seenElsewhere !== null && seenElsewhere >= tier.tier) {
      // In another tab.
      setSeenTier(seenElsewhere)
      return null
    }
    setIsOpen(true)
  }

  const close = () => {
    setSeenTier(tier.tier)
    setIsOpen(false)
  }
  return (
    <BigMoment
      eyebrow={t`Your station has grown`}
      title={tier.name}
      moment="tier.reached"
      onClose={close}
      isPictureWide
      picture={
        <img
          src={getStationIconPath(tier.tier, playerStation?.id)}
          alt=""
          className="h-40 w-72 object-contain drop-shadow-[0_0_40px_rgb(91_224_230/0.5)]"
        />
      }
    >
      <p className="relative m-0 animate-rise-in text-sm text-slate-200 [animation-delay:300ms]">
        <Trans>
          Your buildings add up to a new class of station. Every commander sees its new look on the
          map.
        </Trans>
      </p>
      <button
        type="button"
        onClick={close}
        className={`${stationButtonClassName} relative min-w-40`}
      >
        <Trans>Continue</Trans>
      </button>
    </BigMoment>
  )
}
