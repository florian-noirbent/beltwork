import { isLastDeliveryChance, openContracts } from './needs.js'
import { unitsOf } from './units.js'
import { inventoryOf, freeFreighters } from './view.js'
import type { TradeInput } from './trade.js'

/** One freighter of goods for the cycler. */
export interface DeliveryPlan {
  readonly lines: readonly {
    readonly contractId: string
    readonly resource: string
    readonly quantity: number
  }[]
  readonly rewardCredits: number
  readonly reason: string
}

/**
 * The next delivery to the week's cycler: the contracts of the strategy, the best reward first,
 * each with the units held that it still takes, within one freighter. The units that the next
 * building step costs stay. A small load waits for more, unless it fills the contracts or the last
 * chance of the week comes before the next session.
 *
 * @returns The plan, or `null` when nothing should leave now.
 */
export function nextDelivery({ view, rules, strategy, step }: TradeInput): DeliveryPlan | null {
  if (freeFreighters(view) === 0) {
    return null
  }
  const contracts = openContracts(view, strategy).sort(
    (left, right) => right.reward_per_unit_credits - left.reward_per_unit_credits,
  )
  const held = inventoryOf(view)
  let room = view.hubs.trade_dock?.cargo_units ?? 0
  let open = 0
  let units = 0
  let rewardCredits = 0
  const lines: { contractId: string; resource: string; quantity: number }[] = []
  for (const contract of contracts) {
    const takes = contract.demand_units - contract.committed_units
    open += takes
    const free = unitsOf(held, contract.resource_id) - (step?.cost.get(contract.resource_id) ?? 0)
    const quantity = Math.min(free, takes, room)
    if (quantity < 1) {
      continue
    }
    lines.push({ contractId: contract.id, resource: contract.resource_id, quantity })
    room -= quantity
    units += quantity
    rewardCredits += quantity * contract.reward_per_unit_credits
  }
  if (lines.length === 0) {
    return null
  }
  if (units === open) {
    return { lines, rewardCredits, reason: 'fills what the contracts still take' }
  }
  if (units >= rules.play.delivery_min_units) {
    return { lines, rewardCredits, reason: 'a load worth a freighter for the contracts' }
  }
  return isLastDeliveryChance(view, rules)
    ? { lines, rewardCredits, reason: 'the last chance of the week before the next session' }
    : null
}
