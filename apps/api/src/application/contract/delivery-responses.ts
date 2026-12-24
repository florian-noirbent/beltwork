import type { DeliveryQuoteResponse } from '@beltwork/contracts'
import type { DeliveryTripQuote } from '@beltwork/domain'
import type { DeliveryTarget } from './delivery-target.js'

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
