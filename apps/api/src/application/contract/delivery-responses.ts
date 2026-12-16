import type { DeliveryQuoteResponse } from '@beltwork/contracts'
import type { DeliveryTripQuote } from '@beltwork/domain'
import type { DeliveryTarget } from './delivery-target.js'

/**
 * The body of `POST /v1/contracts/quotes`: every line with its reward and the units its contract
 * can still take, the total reward, and the trip to the cycler.
 *
 * @param target The week and the contracts the quote read.
 * @param quote The quote of `quoteDeliveryTrip`.
 * @returns The response body.
 */
export function toDeliveryQuoteResponse(
  target: DeliveryTarget,
  quote: DeliveryTripQuote,
): DeliveryQuoteResponse {
  return {
    contract_week_id: target.week.id,
    lines: quote.lines.map((line) => {
      const contract = target.contracts.get(line.contractId)
      if (contract === undefined) {
        throw new Error(`the quote priced contract ${line.contractId}, which the target lacks`)
      }
      return {
        contract_id: line.contractId,
        resource_id: line.resourceId,
        quantity: line.quantity,
        reward_per_unit_credits: contract.rewardPerUnit,
        reward_credits: line.rewardCredits,
        max_quantity: contract.demandUnits - line.committedBefore,
      }
    }),
    reward_credits: quote.totalRewardCredits,
    departs_at: new Date(quote.meeting.departAt).toISOString(),
    arrive_at: new Date(quote.meeting.arriveAt).toISOString(),
    meeting_point: { x: quote.meeting.meetingPoint.x, y: quote.meeting.meetingPoint.y },
    return_at: new Date(quote.meeting.returnAt).toISOString(),
  }
}
