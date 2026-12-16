import type { AwayContractResult, AwaySummary, ResourceAmount } from '@beltwork/contracts'
import type { Catalog } from '../../features/catalog/catalog'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatUnits } from '../../pages/market/marketFormat'

/** One titled group of lines of the "While you were away" dialog. */
export type AwaySummarySection = {
  readonly title: string
  readonly lines: readonly string[]
}

/**
 * Whether an away summary has nothing to show: no journal entry and no closed contract. The shell
 * shows no dialog for it, and still marks it seen.
 *
 * @param summary The summary.
 * @returns `true` when the absence left no trace.
 */
export function isAwaySummaryEmpty(summary: AwaySummary): boolean {
  return summary.entry_count === 0 && summary.contracts.length === 0
}

/**
 * Turns an away summary into the sections of its dialog, in the catalog's names, leaving out the
 * sections with nothing in them: resources mined, construction, production, hub trips, deliveries,
 * closed contracts and warnings.
 *
 * @example
 * awaySummarySections(summary, catalog)
 * // [{ title: 'Mining', lines: ['120 Metals', '31 Water Ice'] },
 * //  { title: 'Hub trips', lines: ['1 freighter reached a hub: 420 cr of sales.'] }, ...]
 *
 * @param summary The summary.
 * @param catalog The game catalog, for names.
 * @returns The sections, in that order.
 */
export function awaySummarySections(summary: AwaySummary, catalog: Catalog): AwaySummarySection[] {
  const amounts = (lines: readonly ResourceAmount[]) =>
    lines.map((line) => `${formatUnits(line.amount)} ${catalog.resources.name(line.resource_key)}`)
  const { hub_trips: hubTrips, deliveries, warnings } = summary

  const sections: AwaySummarySection[] = [
    { title: 'Mining', lines: amounts(summary.resources_mined) },
    {
      title: 'Construction',
      lines: summary.buildings_completed.map(({ building_type: type, level }) =>
        level === 1
          ? `${catalog.buildings.name(type)} built.`
          : `${catalog.buildings.name(type)} upgraded to level ${level}.`,
      ),
    },
    {
      title: 'Production',
      lines: summary.factory_batches.map(
        ({ blueprint_id: blueprintId, batches, cycles }) =>
          `${catalog.blueprints.name(blueprintId)}: ${plural(batches, 'batch', 'batches')} finished, ${plural(cycles, 'cycle', 'cycles')}.`,
      ),
    },
    {
      title: 'Hub trips',
      lines: [
        ...(hubTrips.arrivals > 0
          ? [
              `${plural(hubTrips.arrivals, 'freighter', 'freighters')} reached a hub: ${formatCredits(hubTrips.proceeds_credits)} of sales.`,
            ]
          : []),
        ...(hubTrips.goods_received.length > 0
          ? [`Goods received: ${amounts(hubTrips.goods_received).join(', ')}.`]
          : []),
      ],
    },
    {
      title: 'Deliveries',
      lines: [
        ...(deliveries.meetings > 0
          ? [
              `${plural(deliveries.meetings, 'freighter', 'freighters')} met the Aldrin Cycler: ${formatCredits(deliveries.reward_credits)} of contract rewards.`,
            ]
          : []),
        ...(deliveries.goods_delivered.length > 0
          ? [`Goods delivered: ${amounts(deliveries.goods_delivered).join(', ')}.`]
          : []),
      ],
    },
    {
      title: 'Contracts closed',
      lines: summary.contracts.map((contract) => contractLine(contract, catalog)),
    },
    {
      title: 'Warnings',
      lines:
        warnings.count === 0
          ? []
          : [
              ...warnings.latest.map((warning) => warning.description),
              ...(warnings.count > warnings.latest.length
                ? [`And ${formatUnits(warnings.count - warnings.latest.length)} more.`]
                : []),
            ],
    },
  ]
  return sections.filter((section) => section.lines.length > 0)
}

/**
 * The final result of a closed contract, in one sentence.
 *
 * @param contract The result.
 * @param catalog The game catalog, for the resource's name.
 * @returns The text, such as `Metal Plates: filled, 20 / 20 units. You delivered 4 units (rank 2
 *   of 3) for 1,600 cr.`
 */
function contractLine(contract: AwayContractResult, catalog: Catalog): string {
  const progress = `${formatUnits(contract.committed_units)} / ${formatUnits(contract.demand_units)} units`
  return (
    `${catalog.resources.name(contract.resource_id)}: ${contract.filled ? 'filled' : 'not filled'}, ${progress}. ` +
    `You delivered ${plural(contract.own_units, 'unit', 'units')} (rank ${contract.rank} of ${contract.total_contributors}) for ${formatCredits(contract.own_reward_credits)}.`
  )
}

/**
 * A count with its noun.
 *
 * @param count The count.
 * @param one The noun for one.
 * @param many The noun for any other count.
 * @returns The text, such as `1 batch` or `1,204 batches`.
 */
function plural(count: number, one: string, many: string): string {
  return `${formatUnits(count)} ${count === 1 ? one : many}`
}
