import { t } from '@lingui/core/macro'
export function formatCoordinates(x: number, y: number) {
  return t`X: ${Math.round(x)} | Y: ${Math.round(y)}`
}
