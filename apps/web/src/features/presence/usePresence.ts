import { apiRoutes, PRESENCE_INTERVAL_MS } from '@beltwork/contracts'
import { useEffect } from 'react'
import { callRoute } from '../../api/contractClient'
import { isPlayerPresent } from '../../api/playerPresence'

/**
 * Tells the API once a minute that somebody uses the page. A player who watches the map sends no
 * other request for minutes, and their play session would look shorter than it is.
 */
export function usePresence(): void {
  useEffect(() => {
    const timer = setInterval(() => {
      if (isPlayerPresent()) {
        // Only a statistic: the next minute tells it again.
        callRoute(apiRoutes.presence.record).catch(() => {})
      }
    }, PRESENCE_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [])
}
