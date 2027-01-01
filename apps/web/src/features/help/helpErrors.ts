import type { ApiErrorCode } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../api/errors'

const ERROR_MESSAGES: Partial<Record<ApiErrorCode, string>> = {
  trade_dock_required: 'Your station needs a Trade Dock to send a crate.',
  no_free_freighter: 'Every trade ship is away. Wait for one to come home.',
  cargo_capacity_exceeded: 'Your trade ships are too small for this crate.',
  insufficient_inventory: 'Your station does not hold the whole crate.',
  help_request_not_found: 'This crate is no longer needed.',
  help_already_requested: 'You already wait for a crate.',
  help_not_ready: 'You have no request left today.',
  help_option_not_offered: 'Your station has grown: the crates are new. Pick again.',
  rate_limited: 'Too many requests. Wait a moment and try again.',
}

export function helpErrorMessage(error: unknown): string {
  const code = apiErrorCodeOf(error)
  return (code === null ? undefined : ERROR_MESSAGES[code]) ?? 'The request failed. Try again.'
}
