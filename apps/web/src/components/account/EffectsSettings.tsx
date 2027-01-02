import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { areEffectsReduced, setEffectsReduced } from '../../features/effects/motionPreference'
import {
  stationSecondaryButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'

/** Kept on this device, like the sound. */
export function EffectsSettings() {
  const [isReduced, setIsReduced] = useState(areEffectsReduced)

  function toggle() {
    setEffectsReduced(!isReduced)
    setIsReduced(!isReduced)
  }

  return (
    <section aria-label={t`Visual effects`} className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>
        <Trans>Visual effects</Trans>
      </h2>
      <p>
        {isReduced
          ? t`Animations, flying icons and moving backgrounds are off on this device.`
          : t`Animations, flying icons and moving backgrounds are on, unless your device asks for less motion.`}
      </p>
      <button type="button" onClick={toggle} className={`${stationSecondaryButtonClassName} w-fit`}>
        {isReduced ? t`Turn visual effects on` : t`Reduce visual effects`}
      </button>
    </section>
  )
}
