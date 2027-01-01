import { and, asc, count, desc, eq, gt, inArray, lt, lte, or, sql } from 'drizzle-orm'
import type {
  ContractDelivery,
  DeliveredContract,
  ContractRepository,
  LeaderboardPage,
  LeaderboardPageRequest,
  NewContract,
  NewContractWeek,
  NewContribution,
  StoredContract,
  StoredContractWeek,
  StoredContribution,
  StoredPredecessorContract,
} from '../application/ports/contract-repository.js'
import type { ReputationGain } from '../application/ports/player-reputations.js'
import type { Tx } from '../db/client.js'
import { withCyclerLock } from '../db/row-locks.js'
import { accounts, contractContributions, contracts, contractWeeks, players } from '../db/schema.js'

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

  async findWeekById(tx: Tx, contractWeekId: string): Promise<StoredContractWeek | null> {
    const [row] = await tx
      .select(weekColumns)
      .from(contractWeeks)
      .where(eq(contractWeeks.id, contractWeekId))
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

  async findContracts(
    tx: Tx,
    contractIds: readonly string[],
  ): Promise<Map<string, StoredContract>> {
    if (contractIds.length === 0) {
      return new Map()
    }
    const rows = await tx
      .select(contractColumns)
      .from(contracts)
      .where(inArray(contracts.id, [...new Set(contractIds)]))
    return new Map(rows.map((row) => [row.id, toStoredContract(row)]))
  }

  async recordDelivery(tx: Tx, delivery: ContractDelivery): Promise<void> {
    const updated = await tx
      .update(contracts)
      .set({
        committedUnits: delivery.committedAfter,
        filledAt: delivery.filledAt === null ? null : new Date(delivery.filledAt),
      })
      .where(
        and(
          eq(contracts.id, delivery.contractId),
          eq(contracts.committedUnits, delivery.committedBefore),
        ),
      )
      .returning({ id: contracts.id })
    if (updated.length === 0) {
      throw new Error(
        `cannot record a delivery to contract ${delivery.contractId}: its progress is no longer ${delivery.committedBefore}`,
      )
    }
  }

  async addContribution(tx: Tx, contribution: NewContribution): Promise<void> {
    await tx
      .insert(contractContributions)
      .values({
        contractId: contribution.contractId,
        playerId: contribution.playerId,
        units: contribution.units,
        reachedAt: new Date(contribution.reachedAt),
      })
      .onConflictDoUpdate({
        target: [contractContributions.contractId, contractContributions.playerId],
        set: {
          units: sql`${contractContributions.units} + excluded.units`,
          reachedAt: sql`excluded.reached_at`,
        },
      })
  }

  async recordReputationBonuses(
    tx: Tx,
    contractId: string,
    bonuses: readonly ReputationGain[],
  ): Promise<void> {
    for (const { playerId, points } of bonuses) {
      await tx
        .update(contractContributions)
        .set({ reputationBonus: points })
        .where(
          and(
            eq(contractContributions.contractId, contractId),
            eq(contractContributions.playerId, playerId),
          ),
        )
    }
  }

  async findContribution(
    tx: Tx,
    contractId: string,
    playerId: string,
  ): Promise<StoredContribution | null> {
    const [mine] = await tx
      .select({
        units: contractContributions.units,
        reachedAt: contractContributions.reachedAt,
        reputationBonus: contractContributions.reputationBonus,
      })
      .from(contractContributions)
      .where(
        and(
          eq(contractContributions.contractId, contractId),
          eq(contractContributions.playerId, playerId),
        ),
      )
    if (!mine) {
      return null
    }
    // The rows before the player's in the order of `readLeaderboard`. A deleted player's row (null
    // id) is never before another with the same units and instant.
    const [ahead] = await tx
      .select({ count: count() })
      .from(contractContributions)
      .where(
        and(
          eq(contractContributions.contractId, contractId),
          or(
            gt(contractContributions.units, mine.units),
            and(
              eq(contractContributions.units, mine.units),
              or(
                lt(contractContributions.reachedAt, mine.reachedAt),
                and(
                  eq(contractContributions.reachedAt, mine.reachedAt),
                  lt(contractContributions.playerId, playerId),
                ),
              ),
            ),
          ),
        ),
      )
    return {
      rank: (ahead?.count ?? 0) + 1,
      units: mine.units,
      reachedAt: mine.reachedAt.getTime(),
      reputationBonus: mine.reputationBonus,
    }
  }

  async listDeliveredContractsClosedIn(
    tx: Tx,
    playerId: string,
    range: { readonly after: number; readonly until: number },
  ): Promise<DeliveredContract[]> {
    const rows = await tx
      .select({
        ...contractColumns,
        closesAt: contractWeeks.closesAt,
        totalContributors: sql<number>`(
          select count(*) from ${contractContributions} as board
          where board.contract_id = ${contracts.id}
        )`.mapWith(Number),
      })
      .from(contractContributions)
      .innerJoin(contracts, eq(contracts.id, contractContributions.contractId))
      .innerJoin(contractWeeks, eq(contractWeeks.id, contracts.contractWeekId))
      .where(
        and(
          eq(contractContributions.playerId, playerId),
          gt(contractWeeks.closesAt, new Date(range.after)),
          lte(contractWeeks.closesAt, new Date(range.until)),
        ),
      )
      .orderBy(asc(contractWeeks.closesAt), asc(contracts.hubId), asc(contracts.resourceId))
    return rows.map(({ closesAt, totalContributors, ...contract }) => ({
      contract: toStoredContract(contract),
      closesAt: closesAt.getTime(),
      totalContributors,
    }))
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
        reputationBonus: contractContributions.reputationBonus,
      })
      .from(contractContributions)
      .leftJoin(players, eq(players.id, contractContributions.playerId))
      .where(eq(contractContributions.contractId, contractId))
      // The order of `rankContributions`, spelled as `contract_contributions_leaderboard_idx`
      // stores it: a plain `DESC` sorts nulls first, which the index cannot serve.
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
        reputationBonus: row.reputationBonus,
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
