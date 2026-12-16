import { and, asc, count, desc, eq, gt, lt, sql } from 'drizzle-orm'
import type {
  ContractRepository,
  LeaderboardPage,
  LeaderboardPageRequest,
  NewContract,
  NewContractWeek,
  StoredContract,
  StoredContractWeek,
  StoredPredecessorContract,
} from '../application/ports/contract-repository.js'
import type { Tx } from '../db/client.js'
import { withCyclerLock } from '../db/row-locks.js'
import { accounts, contractContributions, contracts, contractWeeks, players } from '../db/schema.js'

/**
 * `ContractRepository` over Drizzle: the tables `contract_weeks`, `contracts` and
 * `contract_contributions`, and the `contract` rows of `accounts`. It is stateless, so one instance
 * serves every transaction.
 */
export class DrizzleContractRepository implements ContractRepository<Tx> {
  async ensureContractAccount(tx: Tx, hubId: string): Promise<boolean> {
    // `accounts_hub_kind_unique_idx` keeps one contract account per hub.
    const created = await tx
      .insert(accounts)
      .values({ kind: 'contract', hubId })
      .onConflictDoNothing()
      .returning({ id: accounts.id })
    return created.length > 0
  }

  lockWeek(tx: Tx, contractWeekId: string): Promise<boolean> {
    return withCyclerLock(tx, contractWeekId)
  }

  async findWeek(tx: Tx, opensAt: number): Promise<StoredContractWeek | null> {
    const [row] = await tx
      .select(weekColumns)
      .from(contractWeeks)
      .where(eq(contractWeeks.opensAt, new Date(opensAt)))
    return row ? toStoredWeek(row) : null
  }

  async findLatestWeekBefore(tx: Tx, opensAt: number): Promise<StoredContractWeek | null> {
    const [row] = await tx
      .select(weekColumns)
      .from(contractWeeks)
      .where(lt(contractWeeks.opensAt, new Date(opensAt)))
      .orderBy(desc(contractWeeks.opensAt))
      .limit(1)
    return row ? toStoredWeek(row) : null
  }

  async hasWeekAfter(tx: Tx, opensAt: number): Promise<boolean> {
    const rows = await tx
      .select({ id: contractWeeks.id })
      .from(contractWeeks)
      .where(gt(contractWeeks.opensAt, new Date(opensAt)))
      .limit(1)
    return rows.length > 0
  }

  async insertWeek(tx: Tx, week: NewContractWeek): Promise<string | null> {
    const [row] = await tx
      .insert(contractWeeks)
      .values({
        opensAt: new Date(week.opensAt),
        closesAt: new Date(week.closesAt),
        entryX: week.path.entry.x,
        entryY: week.path.entry.y,
        exitX: week.path.exit.x,
        exitY: week.path.exit.y,
      })
      .onConflictDoNothing({ target: contractWeeks.opensAt })
      .returning({ id: contractWeeks.id })
    return row?.id ?? null
  }

  async insertContract(tx: Tx, contract: NewContract): Promise<StoredContract> {
    const [row] = await tx.insert(contracts).values(contract).returning(contractColumns)
    if (!row) {
      throw new Error('the insert of a contract returned no row')
    }
    return toStoredContract(row)
  }

  async findPredecessorContract(
    tx: Tx,
    template: { readonly hubId: string; readonly resourceId: string },
    beforeOpensAt: number,
  ): Promise<StoredPredecessorContract | null> {
    const [row] = await tx
      .select({ ...contractColumns, weekOpensAt: contractWeeks.opensAt })
      .from(contracts)
      .innerJoin(contractWeeks, eq(contractWeeks.id, contracts.contractWeekId))
      .where(
        and(
          eq(contracts.hubId, template.hubId),
          eq(contracts.resourceId, template.resourceId),
          lt(contractWeeks.opensAt, new Date(beforeOpensAt)),
        ),
      )
      .orderBy(desc(contractWeeks.opensAt))
      .limit(1)
    return row ? { ...toStoredContract(row), weekOpensAt: row.weekOpensAt.getTime() } : null
  }

  async listContracts(tx: Tx, contractWeekId: string): Promise<StoredContract[]> {
    const rows = await tx
      .select(contractColumns)
      .from(contracts)
      .where(eq(contracts.contractWeekId, contractWeekId))
      .orderBy(asc(contracts.hubId), asc(contracts.resourceId))
    return rows.map(toStoredContract)
  }

  async findContract(tx: Tx, contractId: string): Promise<StoredContract | null> {
    const [row] = await tx
      .select(contractColumns)
      .from(contracts)
      .where(eq(contracts.id, contractId))
    return row ? toStoredContract(row) : null
  }

  async readLeaderboard(
    tx: Tx,
    contractId: string,
    page: LeaderboardPageRequest,
  ): Promise<LeaderboardPage> {
    const [total] = await tx
      .select({ count: count() })
      .from(contractContributions)
      .where(eq(contractContributions.contractId, contractId))
    const rows = await tx
      .select({
        playerId: contractContributions.playerId,
        displayName: players.displayName,
        units: contractContributions.units,
        reachedAt: contractContributions.reachedAt,
      })
      .from(contractContributions)
      .leftJoin(players, eq(players.id, contractContributions.playerId))
      .where(eq(contractContributions.contractId, contractId))
      // The order of `rankContributions`, spelled as `contract_contributions_leaderboard_idx`
      // stores it (`units DESC NULLS LAST`): a plain `DESC` sorts nulls first, which the index
      // cannot serve, and every page would then sort the whole board.
      .orderBy(
        sql`${contractContributions.units} desc nulls last`,
        asc(contractContributions.reachedAt),
        sql`${contractContributions.playerId} asc nulls last`,
      )
      .offset(page.offset)
      .limit(page.limit)
    return {
      totalContributors: total?.count ?? 0,
      entries: rows.map((row, index) => ({
        rank: page.offset + index + 1,
        playerId: row.playerId,
        displayName: row.displayName,
        units: row.units,
        reachedAt: row.reachedAt.getTime(),
      })),
    }
  }
}

const weekColumns = {
  id: contractWeeks.id,
  opensAt: contractWeeks.opensAt,
  closesAt: contractWeeks.closesAt,
  entryX: contractWeeks.entryX,
  entryY: contractWeeks.entryY,
  exitX: contractWeeks.exitX,
  exitY: contractWeeks.exitY,
}

const contractColumns = {
  id: contracts.id,
  contractWeekId: contracts.contractWeekId,
  hubId: contracts.hubId,
  resourceId: contracts.resourceId,
  rewardPerUnit: contracts.rewardPerUnit,
  demandUnits: contracts.demandUnits,
  budgetCredits: contracts.budgetCredits,
  activePlayerDays: contracts.activePlayerDays,
  committedUnits: contracts.committedUnits,
  filledAt: contracts.filledAt,
}

type WeekRow = {
  id: string
  opensAt: Date
  closesAt: Date
  entryX: number
  entryY: number
  exitX: number
  exitY: number
}

function toStoredWeek(row: WeekRow): StoredContractWeek {
  return {
    id: row.id,
    opensAt: row.opensAt.getTime(),
    closesAt: row.closesAt.getTime(),
    path: { entry: { x: row.entryX, y: row.entryY }, exit: { x: row.exitX, y: row.exitY } },
  }
}

type ContractRow = Omit<StoredContract, 'filledAt'> & { filledAt: Date | null }

function toStoredContract(row: ContractRow): StoredContract {
  return {
    id: row.id,
    contractWeekId: row.contractWeekId,
    hubId: row.hubId,
    resourceId: row.resourceId,
    rewardPerUnit: row.rewardPerUnit,
    demandUnits: row.demandUnits,
    budgetCredits: row.budgetCredits,
    activePlayerDays: row.activePlayerDays,
    committedUnits: row.committedUnits,
    filledAt: row.filledAt === null ? null : row.filledAt.getTime(),
  }
}
