import { t } from '@lingui/core/macro'
import type { ApiErrorCode } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../api/errors'

const ERROR_MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  trade_dock_required: t`Your station needs a Trade Dock to send a crate.`,
  no_free_freighter: t`Every trade ship is away. Wait for one to come home.`,
  cargo_capacity_exceeded: t`Your trade ships are too small for this crate.`,
  insufficient_inventory: t`Your station does not hold the whole crate.`,
  help_request_not_found: t`This crate is no longer needed.`,
  help_already_requested: t`You already wait for a crate.`,
  help_not_ready: t`You have no request left today.`,
  help_option_not_offered: t`Your station has grown: the crates are new. Pick again.`,
  rate_limited: t`Too many requests. Wait a moment and try again.`,
}

export function helpErrorMessage(error: unknown): string {
  const code = apiErrorCodeOf(error)
  return (code === null ? undefined : ERROR_MESSAGES[code]) ?? t`The request failed. Try again.`
}
