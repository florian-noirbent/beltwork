import {
  cyclerPath,
  sizeContract,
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
 * The contract weeks of the economy harness (roadmap item `P7-06`), as `ensureContractWeek` of the
 * API creates them (ADR-0011, section 6): each week draws its cycler path with `cyclerPath` from the
 * seed of the run and its `opensAt`, and sizes one contract per template with `sizeContract` from the
 * template's contract of the week before and the connection days of the run. A delivery writes the
 * progress, `filled_at` and the contribution, as the commit does under the cycler lock.
 */

/** The number of daily active players of a run, which changes once (D32). */
export interface DailyActivePlayers {
  /** Players connected on each day before the change, a whole number of at least zero. */
  readonly initial: number
  /**
   * The index of the first week whose budget counts `changed` (its seven days before are counted
   * with the new number), or `null` for a number that never changes.
   */
  readonly changesAtWeek: number | null
  /** Players connected on each day from the change on. */
  readonly changed: number
}

/** One contract of a week, with its progress. */
export interface HarnessContract {
  /** `<week index>:<resource id>`. */
  readonly id: string
  readonly template: HarnessContractTemplate
  /** The terms it was created with: they never change (ADR-0011, section 1). */
  readonly terms: ContractTerms
  committedUnits: number
  /** The commit instant of the line that filled it, or `null` while it is not full. */
  filledAt: number | null
  /** The units each bot committed, by bot id. */
  readonly contributions: Map<string, number>
  /** The credits its deliveries paid: `committedUnits * rewardPerUnit`. */
  paidCredits: number
}

/** One contract week of the run. */
export interface HarnessWeek extends ContractWeek {
  /** 0 for the first week of the run. */
  readonly index: number
  readonly id: string
  readonly path: DrawnCyclerPath
  /** The connection days counted for its budgets: the seven days before it. */
  readonly countedPlayerDays: number
  readonly contracts: readonly HarnessContract[]
  /** Whether the next week has been created, after which this one takes no delivery. */
  hasSuccessor: boolean
}

/** The weeks of a run, oldest first. */
export class ContractBoard {
  private readonly allWeeks: HarnessWeek[] = []

  /**
   * @param rules The harness rules.
   * @param seed The seed the cycler paths are drawn from (`cycler.seed` by default).
   * @param players The daily active players of the run.
   */
  constructor(
    private readonly rules: HarnessRules,
    private readonly seed: string,
    private readonly players: DailyActivePlayers,
  ) {}

  /**
   * Creates the next week of the run, which must open where the last one closes.
   *
   * @param week The week to create.
   * @returns The new week.
   * @throws Error when the week does not follow the last one.
   */
  open(week: ContractWeek): HarnessWeek {
    const previous = this.allWeeks.at(-1)
    if (previous !== undefined && previous.closesAt !== week.opensAt) {
      throw new Error(`week ${String(week.opensAt)} does not follow ${String(previous.opensAt)}`)
    }
    const index = this.allWeeks.length
    const countedPlayerDays = 7 * this.dailyActivePlayers(index)
    const id = `week-${String(index)}`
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
      contracts: this.rules.contracts.templates.map((template) => ({
        id: `${String(index)}:${template.resourceId}`,
        template,
        terms: sizeContract({
          previous: previous ? predecessorOf(previous, template) : null,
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
      })),
      hasSuccessor: false,
    }
    if (previous !== undefined) {
      previous.hasSuccessor = true
    }
    this.allWeeks.push(created)
    return created
  }

  /** The players connected on each day of the week before week `index`. */
  dailyActivePlayers(index: number): number {
    const { changesAtWeek, initial, changed } = this.players
    return changesAtWeek !== null && index >= changesAtWeek ? changed : initial
  }

  /** Every week created so far, oldest first. */
  weeks(): readonly HarnessWeek[] {
    return this.allWeeks
  }

  /**
   * The week open at an instant.
   *
   * @returns The week, or `null` when none of the weeks created holds the instant.
   */
  weekAt(at: number): HarnessWeek | null {
    return this.allWeeks.find((week) => week.opensAt <= at && at < week.closesAt) ?? null
  }

  /** A week as `quoteDeliveryTrip` reads it. */
  deliveryWeek(week: HarnessWeek): DeliveryWeek {
    return {
      opensAt: week.opensAt,
      closesAt: week.closesAt,
      path: week.path,
      hasSuccessor: week.hasSuccessor,
    }
  }

  /** The contracts of a week as `quoteDeliveryTrip` reads them, by id. */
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

  /**
   * Writes a committed delivery: the progress of every contract it names, `filled_at` for a line
   * that fills its contract, the bot's contribution and the credits paid.
   *
   * @param week The week delivered to.
   * @param quote The quote the trip was committed with.
   * @param botId The bot that delivered.
   * @param at The commit instant.
   * @throws Error when the quote does not match the progress, which a stale quote would cause.
   */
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
}

/** What `sizeContract` reads of a template's contract of a finished week. */
function predecessorOf(week: HarnessWeek, template: HarnessContractTemplate): PredecessorContract {
  const contract = week.contracts.find(
    (candidate) =>
      candidate.template.hubId === template.hubId &&
      candidate.template.resourceId === template.resourceId,
  )
  if (contract === undefined) {
    throw new Error(`week ${week.id} has no contract of ${template.resourceId}`)
  }
  return {
    rewardPerUnit: contract.terms.rewardPerUnit,
    demandUnits: contract.terms.demandUnits,
    committedUnits: contract.committedUnits,
    filledAfterMs: contract.filledAt === null ? null : contract.filledAt - week.opensAt,
  }
}
