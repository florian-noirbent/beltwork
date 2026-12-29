import type { AwayContractResult, AwaySummary, ResourceAmount } from '@beltwork/contracts'
import type { Catalog } from '../../features/catalog/catalog'
import { stationBuildingPath } from '../../features/station/stationLinks'
import type { StationContextValue } from '../../features/station/stationContext'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatUnits } from '../../pages/market/marketFormat'
import { waitingRigCount } from '../../pages/station/stationShips'

type AwaySummarySection = {
  readonly title: string
  readonly lines: readonly string[]
}

type IdleItem = {
  readonly text: string
  /** Where the player gives the order. */
  readonly link: { readonly to: string; readonly label: string }
}

/** Then the dialog says so, and lists what stands idle (`idleItems`). */
export function isAwaySummaryEmpty(summary: AwaySummary): boolean {
  return summary.entry_count === 0 && summary.contracts.length === 0
}

/** Leaves out the sections with nothing in them. */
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

/** What the player could start now: the rigs at home and the factories without a job. */
export function idleItems(
  {
    buildings,
    activeMiningOperations,
    miningRigCapacity,
  }: Pick<StationContextValue, 'buildings' | 'activeMiningOperations' | 'miningRigCapacity'>,
  catalog: Catalog,
): IdleItem[] {
  const rigs = waitingRigCount({ miningOperations: activeMiningOperations, miningRigCapacity })
  const factoryTypes = new Set(catalog.blueprints.all.map((blueprint) => blueprint.buildingId))
  const idleFactories = buildings.filter(
    ({ type, level, status, factoryJob }) =>
      factoryTypes.has(type) &&
      level >= 1 &&
      status === 'idle' &&
      (factoryJob === null || factoryJob.status === 'completed'),
  )
  return [
    ...(rigs > 0
      ? [
          {
            text: `${plural(rigs, 'mining rig', 'mining rigs')} at home`,
            link: { to: '/map', label: 'Open the map' },
          },
        ]
      : []),
    ...idleFactories.map(({ type }) => ({
      text: `${catalog.buildings.name(type)} without a job`,
      link: { to: stationBuildingPath(type), label: `Open the ${catalog.buildings.name(type)}` },
    })),
  ]
}

function contractLine(contract: AwayContractResult, catalog: Catalog): string {
  const progress = `${formatUnits(contract.committed_units)} / ${formatUnits(contract.demand_units)} units`
  return (
    `${catalog.resources.name(contract.resource_id)}: ${contract.filled ? 'filled' : 'not filled'}, ${progress}. ` +
    `You delivered ${plural(contract.own_units, 'unit', 'units')} (rank ${contract.rank} of ${contract.total_contributors}) for ${formatCredits(contract.own_reward_credits)}.`
  )
}

function plural(count: number, one: string, many: string): string {
  return `${formatUnits(count)} ${count === 1 ? one : many}`
}
