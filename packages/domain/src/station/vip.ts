import type { StationState } from './state.js'

/** Whether the paid VIP time covers an instant. Its end is not included. */
export function isVip(state: Pick<StationState, 'vipUntil'>, at: number): boolean {
  return state.vipUntil !== null && at < state.vipUntil
}
