import type { AwayContractResult, AwaySummary, ResourceAmount } from '@beltwork/contracts'
import type { Catalog } from '../../features/catalog/catalog'
import { stationBuildingPath } from '../../features/station/stationLinks'
import type { StationContextValue } from '../../features/station/stationContext'
import { formatCredits } from '../../features/wallet/creditsFormat'
import { formatUnits } from '../../pages/market/marketFormat'
import { waitingRigCount } from '../../pages/station/stationShips'

export type AwaySummaryLine = {
  readonly text: string
  /** What the line brought to the station: `credits`, or the keys of goods. */
  readonly gains: readonly string[]
  /** The amount at the start of the text. */
  readonly amount: number | null
}

type AwaySummarySection = {
  readonly title: string
  readonly lines: readonly AwaySummaryLine[]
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

function line(text: string, gains: readonly string[] = []): AwaySummaryLine {
  return { text, gains, amount: null }
}

/** Leaves out the sections with nothing in them. */
export function awaySummarySections(summary: AwaySummary, catalog: Catalog): AwaySummarySection[] {
  const amounts = (lines: readonly ResourceAmount[]) =>
    lines.map(
      ({ amount, resource_key: key }) => `${formatUnits(amount)} ${catalog.resources.name(key)}`,
    )
  const { hub_trips: hubTrips, deliveries, warnings } = summary

  const sections: AwaySummarySection[] = [
    {
      title: 'Mining',
      lines: amounts(summary.resources_mined).map((text, index) => {
        const { amount, resource_key: key } = summary.resources_mined[index]
        return { text, gains: [key], amount }
      }),
    },
    {
      title: 'Construction',
      lines: summary.buildings_completed.map(({ building_type: type, level }) =>
        line(
          level === 1
            ? `${catalog.buildings.name(type)} built.`
            : `${catalog.buildings.name(type)} upgraded to level ${level}.`,
        ),
      ),
    },
    {
      title: 'Production',
      lines: summary.factory_batches.map(({ blueprint_id: blueprintId, batches, cycles }) =>
        line(
          `${catalog.blueprints.name(blueprintId)}: ${plural(batches, 'batch', 'batches')} finished, ${plural(cycles, 'cycle', 'cycles')}.`,
        ),
      ),
    },
    {
      title: 'Hub trips',
      lines: [
        ...(hubTrips.arrivals > 0
          ? [
              line(
                `${plural(hubTrips.arrivals, 'freighter', 'freighters')} reached a hub: ${formatCredits(hubTrips.proceeds_credits)} of sales.`,
                hubTrips.proceeds_credits > 0 ? ['credits'] : [],
              ),
            ]
          : []),
        ...(hubTrips.goods_received.length > 0
          ? [
              line(
                `Goods received: ${amounts(hubTrips.goods_received).join(', ')}.`,
                hubTrips.goods_received.map(({ resource_key: key }) => key),
              ),
            ]
          : []),
      ],
    },
    {
      title: 'Deliveries',
      lines: [
        ...(deliveries.meetings > 0
          ? [
              line(
                `${plural(deliveries.meetings, 'freighter', 'freighters')} met the Aldrin Cycler: ${formatCredits(deliveries.reward_credits)} of contract rewards.`,
                deliveries.reward_credits > 0 ? ['credits'] : [],
              ),
            ]
          : []),
        ...(deliveries.goods_delivered.length > 0
          ? [line(`Goods delivered: ${amounts(deliveries.goods_delivered).join(', ')}.`)]
          : []),
      ],
    },
    {
      title: 'Help received',
      lines: summary.help_received.map(({ amount, resource_key: key }, index) => ({
        text: amounts(summary.help_received)[index],
        gains: [key],
        amount,
      })),
    },
    {
      title: 'Contracts closed',
      lines: summary.contracts.map((contract) => line(contractLine(contract, catalog))),
    },
    {
      title: 'Warnings',
      lines:
        warnings.count === 0
          ? []
          : [
              ...warnings.latest.map(({ description }) => line(description)),
              ...(warnings.count > warnings.latest.length
                ? [line(`And ${formatUnits(warnings.count - warnings.latest.length)} more.`)]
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
    `You delivered ${plural(contract.own_units, 'unit', 'units')} (rank ${contract.rank} of ${contract.total_contributors}) for ${formatCredits(contract.own_reward_credits)} and ${formatUnits(contract.own_reward_credits)} reputation${contract.reputation_bonus === 0 ? '' : ` plus a bonus of ${formatUnits(contract.reputation_bonus)}`}.`
  )
}

function plural(count: number, one: string, many: string): string {
  return `${formatUnits(count)} ${count === 1 ? one : many}`
}
