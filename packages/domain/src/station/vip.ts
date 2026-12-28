import type { StationState } from './state.js'

export function isVip(state: Pick<StationState, 'vipUntil'>, at: number): boolean {
  return state.vipUntil !== null && at < state.vipUntil
}
