import {
  contractDemandLimitErrorSchema,
  cyclerOutOfReachErrorSchema,
  type ContractDemandLimitDetail,
  type CyclerOutOfReachDetail,
} from '@beltwork/contracts'
import { ApiRequestError } from '../../api/errors'

/**
 * Reads the details of the two delivery refusals that the trip to the cycler answers itself, from
 * an error thrown by a quote or a commit.
 */

/**
 * The lines refused with `409 contract_demand_limit`, each with the largest quantity its contract
 * can still take.
 *
 * @param error Anything caught from a quote or a commit.
 * @returns The details, or `null` for any other error.
 */
export function contractDemandLimitDetailsOf(error: unknown): ContractDemandLimitDetail[] | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'contract_demand_limit') {
    return null
  }
  const parsed = contractDemandLimitErrorSchema.safeParse(error.body)
  return parsed.success ? parsed.data.details : null
}

/**
 * The detail of `409 cycler_out_of_reach`: the station's last instant for a delivery.
 *
 * @param error Anything caught from a quote or a commit.
 * @returns The detail, or `null` for any other error.
 */
export function cyclerOutOfReachDetailOf(error: unknown): CyclerOutOfReachDetail | null {
  if (!(error instanceof ApiRequestError) || error.code !== 'cycler_out_of_reach') {
    return null
  }
  const parsed = cyclerOutOfReachErrorSchema.safeParse(error.body)
  return parsed.success ? (parsed.data.details[0] ?? null) : null
}
