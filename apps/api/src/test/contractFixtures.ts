import { cyclerPath, weekOf, type ContractWeek, type CyclerPath } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import {
  contractWeekRulesFromCatalog,
  issuingHubIds,
  type ContractTemplateRules,
  type ContractWeekRules,
} from '../application/contract/contract-rules.js'
import {
  ensureContractWeek,
  type EnsureContractWeekOutcome,
} from '../application/contract/ensure-contract-week.js'
import type { StoredContract } from '../application/ports/contract-repository.js'
import { db } from '../db/client.js'
import { contracts, contractWeeks, hubs, playerConnectionDays, players } from '../db/schema.js'
import { contractPorts } from '../services/contract.service.js'
import { clearTestDatabase } from './testDatabase.js'
import { testGameCatalog } from './testGameConfig.js'

/** The contract rules of the repository's config. */
export const testContractRules: ContractWeekRules = contractWeekRulesFromCatalog(testGameCatalog)

const DAY_MS = 86_400_000

/**
 * The template of the rules for a hub, the first it lists.
 *
 * @param hubId Issuing hub.
 * @param rules The rules. Defaults to the repository's.
 * @returns The template.
 */
export function templateOf(
  hubId: string,
  rules: ContractWeekRules = testContractRules,
): ContractTemplateRules {
  const template = rules.templates.find((candidate) => candidate.hubId === hubId)
  if (template === undefined) {
    throw new Error(`no contract template for hub ${hubId}`)
  }
  return template
}

/** The first template of the repository's config. */
export const FIRST_TEMPLATE: ContractTemplateRules = firstTemplate()

function firstTemplate(): ContractTemplateRules {
  const [template] = testContractRules.templates
  if (template === undefined) {
    throw new Error('contracts.json lists no template')
  }
  return template
}

/**
 * The contract week of an ISO instant.
 *
 * @param iso Any instant of the week.
 * @returns The week.
 */
export function weekAt(iso: string): ContractWeek {
  return weekOf(Date.parse(iso))
}

/**
 * The week that opens `weeks` weeks after another.
 *
 * @param week A week.
 * @param weeks Whole weeks, negative for earlier ones.
 * @returns The week.
 */
export function weekAfter(week: ContractWeek, weeks: number): ContractWeek {
  return weekOf(week.opensAt + weeks * 7 * DAY_MS)
}

/** Creates the hub rows of the issuing hubs, as the hub step of the bootstrap does. */
export async function insertIssuingHubs(rules: ContractWeekRules = testContractRules) {
  await db
    .insert(hubs)
    .values(issuingHubIds(rules).map((id) => ({ id })))
    .onConflictDoNothing()
}

/**
 * Empties the test database (`clearTestDatabase`) and creates the rows of the issuing hubs, as the
 * world bootstrap does. A test that reads the map needs them: the map read creates the current
 * contract week when it has no row (roadmap item `P7-11`), and its contracts name the issuing hubs.
 */
export async function clearTestDatabaseWithIssuingHubs(): Promise<void> {
  await clearTestDatabase()
  await insertIssuingHubs()
}

/**
 * Runs `ensureContractWeek` on the test database.
 *
 * @param week The week.
 * @param rules The rules. Defaults to the repository's.
 * @returns Its outcome.
 */
export function ensureTestWeek(
  week: ContractWeek,
  rules: ContractWeekRules = testContractRules,
): Promise<EnsureContractWeekOutcome> {
  return ensureContractWeek(contractPorts({ db, catalog: testGameCatalog }), rules, week)
}

/**
 * Inserts the row of a week, by default with the path the config draws for it, the way a past
 * creation would have, and no contract.
 *
 * @param week The week.
 * @param path The cycler's path. Defaults to the config's for the week.
 * @returns The row's id.
 */
export async function insertWeekRow(
  week: ContractWeek,
  path: CyclerPath = configPathOf(week),
): Promise<string> {
  const [row] = await db
    .insert(contractWeeks)
    .values({
      opensAt: new Date(week.opensAt),
      closesAt: new Date(week.closesAt),
      entryX: path.entry.x,
      entryY: path.entry.y,
      exitX: path.exit.x,
      exitY: path.exit.y,
    })
    .returning({ id: contractWeeks.id })
  if (!row) {
    throw new Error('no contract week inserted')
  }
  return row.id
}

/**
 * The path the config draws for a week.
 *
 * @param week The week.
 * @returns The path of `cyclerPath` for the config's seed, margin and map.
 */
export function configPathOf(week: ContractWeek): CyclerPath {
  const rules = testContractRules
  return cyclerPath(rules.cyclerSeed, week, rules.worldBounds, rules.edgeMarginPermille)
}

/**
 * The id of a week's row.
 *
 * @param week The week.
 * @returns The id.
 * @throws Error when the week has no row.
 */
export async function weekIdOf(week: ContractWeek): Promise<string> {
  const [row] = await db
    .select({ id: contractWeeks.id })
    .from(contractWeeks)
    .where(eq(contractWeeks.opensAt, new Date(week.opensAt)))
  if (!row) {
    throw new Error(`the week of ${new Date(week.opensAt).toISOString()} has no row`)
  }
  return row.id
}

/** What a contract row inserted by a test has. */
export type TestContractRow = {
  contractWeekId: string
  template?: ContractTemplateRules
  rewardPerUnit: number
  demandUnits: number
  committedUnits?: number
  filledAt?: Date | null
  budgetCredits?: number
  activePlayerDays?: number
}

/**
 * Inserts a contract row with the given terms and progress.
 *
 * @param row The contract.
 * @returns Its id.
 */
export async function insertContractRow(row: TestContractRow): Promise<string> {
  const template = row.template ?? FIRST_TEMPLATE
  const [inserted] = await db
    .insert(contracts)
    .values({
      contractWeekId: row.contractWeekId,
      hubId: template.hubId,
      resourceId: template.resourceId,
      rewardPerUnit: row.rewardPerUnit,
      demandUnits: row.demandUnits,
      budgetCredits: row.budgetCredits ?? row.rewardPerUnit * row.demandUnits,
      activePlayerDays: row.activePlayerDays ?? 7,
      committedUnits: row.committedUnits ?? 0,
      filledAt: row.filledAt ?? null,
    })
    .returning({ id: contracts.id })
  if (!inserted) {
    throw new Error('no contract inserted')
  }
  return inserted.id
}

/**
 * The contract of a template in a week, as stored.
 *
 * @param contractWeekId The week.
 * @param template The template. Defaults to the first.
 * @returns The row.
 */
export async function contractOf(
  contractWeekId: string,
  template: ContractTemplateRules = FIRST_TEMPLATE,
): Promise<StoredContract> {
  const rows = await db.select().from(contracts).where(eq(contracts.contractWeekId, contractWeekId))
  const row = rows.find(
    (candidate) =>
      candidate.hubId === template.hubId && candidate.resourceId === template.resourceId,
  )
  if (!row) {
    throw new Error(`no contract of ${template.hubId}/${template.resourceId} in the week`)
  }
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

/**
 * Inserts registered players with a connection on each of the seven UTC days before a week, so
 * that the week counts `players * 7` active player days.
 *
 * @param week The week whose count the rows feed.
 * @param playerCount Number of players.
 */
export async function insertDailyPlayers(week: ContractWeek, playerCount: number): Promise<void> {
  for (let index = 0; index < playerCount; index += 1) {
    const [player] = await db
      .insert(players)
      .values({ displayName: `Daily ${String(index)}`, authType: 'local' })
      .returning({ id: players.id })
    if (!player) {
      throw new Error('no player inserted')
    }
    await db.insert(playerConnectionDays).values(
      Array.from({ length: 7 }, (_, day) => ({
        playerId: player.id,
        day: new Date(week.opensAt - (day + 1) * DAY_MS).toISOString().slice(0, 10),
      })),
    )
  }
}

/** Every contract week and contract row, in a stable order, to compare two states. */
export async function snapshotContractRows() {
  const weeks = await db.select().from(contractWeeks).orderBy(contractWeeks.opensAt)
  const contractRows = await db
    .select()
    .from(contracts)
    .orderBy(contracts.createdAt, contracts.hubId, contracts.resourceId)
  return { weeks, contracts: contractRows }
}
