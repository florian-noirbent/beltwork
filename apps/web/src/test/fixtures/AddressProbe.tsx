import { useLocation } from 'react-router-dom'

/** Shows the address of a `MemoryRouter`, which the window does not. */
export function AddressProbe() {
  const { pathname, search, hash } = useLocation()
  return <p data-testid="address">{`${pathname}${search}${hash}`}</p>
}
