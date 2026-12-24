import {
  contractDemandLimitErrorSchema,
  cyclerOutOfReachErrorSchema,
  type ContractDemandLimitDetail,
  type CyclerOutOfReachDetail,
} from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

/** With the largest quantity that each contract can still take. */
export function contractDemandLimitDetailsOf(error: unknown): ContractDemandLimitDetail[] | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'contract_demand_limit') {
    return null
  }
  const parsed = contractDemandLimitErrorSchema.safeParse(error.body)
  return parsed.success ? parsed.data.details : null
}

export function cyclerOutOfReachDetailOf(error: unknown): CyclerOutOfReachDetail | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'cycler_out_of_reach') {
    return null
  }
  const parsed = cyclerOutOfReachErrorSchema.safeParse(error.body)
  return parsed.success ? (parsed.data.details[0] ?? null) : null
}
