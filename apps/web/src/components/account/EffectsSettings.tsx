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
    <section aria-label="Visual effects" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Visual effects</h2>
      <p>
        {isReduced
          ? 'Animations, flying icons and moving backgrounds are off on this device.'
          : 'Animations, flying icons and moving backgrounds are on, unless your device asks for less motion.'}
      </p>
      <button type="button" onClick={toggle} className={`${stationSecondaryButtonClassName} w-fit`}>
        {isReduced ? 'Turn visual effects on' : 'Reduce visual effects'}
      </button>
    </section>
  )
}
