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

export const testContractRules: ContractWeekRules = contractWeekRulesFromCatalog(testGameCatalog)

const DAY_MS = 86_400_000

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

/** Its turns are the weeks an even number of weeks from 2026-12-14. */
export const FIRST_TEMPLATE: ContractTemplateRules = firstTemplate()

function firstTemplate(): ContractTemplateRules {
  const [template] = testContractRules.templates
  if (template === undefined) {
    throw new Error('contracts.json lists no template')
  }
  return template
}

export function weekAt(iso: string): ContractWeek {
  return weekOf(Date.parse(iso))
}

/** The week that opens `weeks` weeks after another. */
export function weekAfter(week: ContractWeek, weeks: number): ContractWeek {
  return weekOf(week.opensAt + weeks * 7 * DAY_MS)
}

/** As the hub step of the bootstrap does. */
export async function insertIssuingHubs(rules: ContractWeekRules = testContractRules) {
  await db
    .insert(hubs)
    .values(issuingHubIds(rules).map((id) => ({ id })))
    .onConflictDoNothing()
}

/**
 * A test that reads the map needs the issuing hubs: the map read creates the current contract week
 * when it has no row.
 */
export async function clearTestDatabaseWithIssuingHubs(): Promise<void> {
  await clearTestDatabase()
  await insertIssuingHubs()
}

export function ensureTestWeek(
  week: ContractWeek,
  rules: ContractWeekRules = testContractRules,
): Promise<EnsureContractWeekOutcome> {
  return ensureContractWeek(contractPorts({ db, catalog: testGameCatalog }), rules, week)
}

/** By default with the path the config draws for it, and no contract. */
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

/** The path the config draws for a week. */
export function configPathOf(week: ContractWeek): CyclerPath {
  const rules = testContractRules
  return cyclerPath(rules.cyclerSeed, week, rules.worldBounds, rules.edgeMarginPermille)
}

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

type TestContractRow = {
  contractWeekId: string
  template?: ContractTemplateRules
  rewardPerUnit: number
  demandUnits: number
  committedUnits?: number
  filledAt?: Date | null
  budgetCredits?: number
  activePlayerDays?: number
}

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
 * With a connection on each of the seven UTC days before a week, so the week counts `players * 7`
 * active player days.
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

/** In a stable order. */
export async function snapshotContractRows() {
  const weeks = await db.select().from(contractWeeks).orderBy(contractWeeks.opensAt)
  const contractRows = await db
    .select()
    .from(contracts)
    .orderBy(contracts.createdAt, contracts.hubId, contracts.resourceId)
  return { weeks, contracts: contractRows }
}
