import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

function tokenOf(hash: string): string | null {
  return new URLSearchParams(hash.slice(1)).get('token') || null
}

/**
 * The secret of a link from an email, `/page#token=...`, or `null` without one. It leaves the
 * address bar and the history at once.
 */
export function useHashToken(): string | null {
  const { pathname, hash } = useLocation()
  const navigate = useNavigate()
  const tokenInAddress = tokenOf(hash)
  const [token, setToken] = useState(tokenInAddress)
  // A second link opened in the same tab changes only the hash, so the page stays mounted.
  if (tokenInAddress !== null && tokenInAddress !== token) {
    setToken(tokenInAddress)
  }

  useEffect(() => {
    if (tokenInAddress !== null) {
      navigate(pathname, { replace: true })
    }
  }, [navigate, pathname, tokenInAddress])

  return token
}
