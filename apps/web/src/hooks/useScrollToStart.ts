import { useEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/**
 * For a page that scrolls with the window: it opens at its top, or at the section that the hash
 * names. The browser itself restores the position after Back and Forward.
 */
export function useScrollToStart() {
  const { pathname, hash } = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    const section = hash === '' ? null : document.getElementById(hash.slice(1))
    if (section !== null) {
      section.scrollIntoView()
    } else if (navigationType !== 'POP') {
      window.scrollTo(0, 0)
    }
  }, [pathname, hash, navigationType])
}
