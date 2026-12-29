import { useEffect, useState } from 'react'
import { FormMessage } from '../components/account/FormMessage'
import {
  stationSecondaryButtonClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../components/styles'
import { areNotificationsOn, turnNotificationsOff, turnNotificationsOn } from './phoneNotifications'

/** On the account page of the phone apps. */
export function NotificationSettings() {
  /** `null` until the phone has answered. */
  const [isOn, setIsOn] = useState<boolean | null>(null)
  const [isRefused, setIsRefused] = useState(false)

  useEffect(() => {
    areNotificationsOn().then(setIsOn, () => setIsOn(false))
  }, [])

  async function toggle() {
    if (isOn) {
      await turnNotificationsOff()
      setIsOn(false)
      return
    }
    const isAllowed = await turnNotificationsOn().catch(() => false)
    setIsOn(isAllowed)
    setIsRefused(!isAllowed)
  }

  return (
    <section aria-label="Notifications" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Notifications</h2>
      <p>
        While the game is closed, your phone can tell you when a rig or a freighter is home and when
        a building is ready.
      </p>
      {isRefused ? (
        <FormMessage
          message={{
            kind: 'failed',
            text: 'Your phone blocks them. Allow notifications for Beltwork in its settings.',
          }}
        />
      ) : null}
      <button
        type="button"
        disabled={isOn === null}
        onClick={() => void toggle()}
        className={`${stationSecondaryButtonClassName} w-fit`}
      >
        {isOn ? 'Turn notifications off' : 'Turn notifications on'}
      </button>
    </section>
  )
}
