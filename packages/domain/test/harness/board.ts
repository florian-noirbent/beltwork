import {
  cyclerPath,
  sizeContract,
  templateOfWeek,
  type ContractState,
  type ContractTerms,
  type ContractWeek,
  type DeliveryTripQuote,
  type DeliveryWeek,
  type DrawnCyclerPath,
  type PredecessorContract,
} from '../../src/index.js'
import type { HarnessContractTemplate, HarnessRules } from './rules.js'

/**
 * The contract weeks of the economy harness, created as `ensureContractWeek` of the API does
 * (ADR-0011, section 6).
 */

/** It changes once. */
export interface DailyActivePlayers {
  readonly initial: number
  /**
   * Index of the first week whose budget counts `changed`, or `null` for a number that never
   * changes.
   */
  readonly changesAtWeek: number | null
  readonly changed: number
}

export interface HarnessContract {
  /** `<week index>:<resource id>`. */
  readonly id: string
  readonly template: HarnessContractTemplate
  /** They never change (ADR-0011, section 1). */
  readonly terms: ContractTerms
  committedUnits: number
  /** `null` while it is not full. */
  filledAt: number | null
  /** By bot id. */
  readonly contributions: Map<string, number>
  paidCredits: number
}

export interface HarnessWeek extends ContractWeek {
  readonly index: number
  readonly id: string
  readonly path: DrawnCyclerPath
  /** Of the seven days before the week. */
  readonly countedPlayerDays: number
  readonly contracts: readonly HarnessContract[]
  /** This week then takes no delivery. */
  hasSuccessor: boolean
}

export class ContractBoard {
  private readonly allWeeks: HarnessWeek[] = []

  constructor(
    private readonly rules: HarnessRules,
    private readonly seed: string,
    private readonly players: DailyActivePlayers,
  ) {}

  /** It must open where the last week closes. */
  open(week: ContractWeek): HarnessWeek {
    const previous = this.allWeeks.at(-1)
    if (previous !== undefined && previous.closesAt !== week.opensAt) {
      throw new Error(`week ${String(week.opensAt)} does not follow ${String(previous.opensAt)}`)
    }
    const index = this.allWeeks.length
    const countedPlayerDays = 7 * this.dailyActivePlayers(index)
    const id = `week-${String(index)}`
    const template = templateOfWeek(week, this.rules.contracts.templates)
    const created: HarnessWeek = {
      ...week,
      index,
      id,
      path: cyclerPath(
        this.seed,
        week,
        this.rules.contracts.worldBounds,
        this.rules.contracts.edgeMarginPermille,
      ),
      countedPlayerDays,
      contracts: [
        {
          id: `${String(index)}:${template.resourceId}`,
          template,
          terms: sizeContract({
            previous: this.predecessorOf(template),
            priceRange: template.priceRange,
            controller: template.controller,
            baseBudgetCredits: template.baseBudgetCredits,
            countedPlayerDays,
            minDailyActivePlayers: this.rules.contracts.minDailyActivePlayers,
          }),
          committedUnits: 0,
          filledAt: null,
          contributions: new Map(),
          paidCredits: 0,
        },
      ],
      hasSuccessor: false,
    }
    if (previous !== undefined) {
      previous.hasSuccessor = true
    }
    this.allWeeks.push(created)
    return created
  }

  /** On each day of the week before week `index`. */
  dailyActivePlayers(index: number): number {
    const { changesAtWeek, initial, changed } = this.players
    return changesAtWeek !== null && index >= changesAtWeek ? changed : initial
  }

  weeks(): readonly HarnessWeek[] {
    return this.allWeeks
  }

  weekAt(at: number): HarnessWeek | null {
    return this.allWeeks.find((week) => week.opensAt <= at && at < week.closesAt) ?? null
  }

  /** As `quoteDeliveryTrip` reads it. */
  deliveryWeek(week: HarnessWeek): DeliveryWeek {
    return {
      opensAt: week.opensAt,
      closesAt: week.closesAt,
      path: week.path,
      hasSuccessor: week.hasSuccessor,
    }
  }

  /** As `quoteDeliveryTrip` reads them, by id. */
  contractStates(week: HarnessWeek): Map<string, ContractState> {
    return new Map(
      week.contracts.map((contract) => [
        contract.id,
        {
          id: contract.id,
          resourceId: contract.template.resourceId,
          rewardPerUnit: contract.terms.rewardPerUnit,
          demandUnits: contract.terms.demandUnits,
          committedUnits: contract.committedUnits,
        },
      ]),
    )
  }

  applyDelivery(week: HarnessWeek, quote: DeliveryTripQuote, botId: string, at: number): void {
    for (const line of quote.lines) {
      const contract = week.contracts.find((candidate) => candidate.id === line.contractId)
      if (contract === undefined || contract.committedUnits !== line.committedBefore) {
        throw new Error(`stale delivery quote for contract ${line.contractId}`)
      }
      contract.committedUnits = line.committedAfter
      contract.paidCredits += line.rewardCredits
      contract.contributions.set(botId, (contract.contributions.get(botId) ?? 0) + line.quantity)
      if (line.fills) {
        contract.filledAt = at
      }
    }
  }

  /** What `sizeContract` reads of the template's latest contract. */
  private predecessorOf(template: HarnessContractTemplate): PredecessorContract | null {
    const week = this.latestWeekOf(template.resourceId, this.allWeeks.length)
    const contract = week?.contracts[0]
    if (week === undefined || contract === undefined) {
      return null
    }
    return {
      rewardPerUnit: contract.terms.rewardPerUnit,
      demandUnits: contract.terms.demandUnits,
      committedUnits: contract.committedUnits,
      filledAfterMs: contract.filledAt === null ? null : contract.filledAt - week.opensAt,
    }
  }

  /** The latest week before week `index` whose contract asks for the resource. */
  latestWeekOf(resourceId: string, index: number): HarnessWeek | undefined {
    return this.allWeeks
      .slice(0, index)
      .filter((week) =>
        week.contracts.some((contract) => contract.template.resourceId === resourceId),
      )
      .at(-1)
  }
}
