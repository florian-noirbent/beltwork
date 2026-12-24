import { planAsteroidBeltTopUp } from '@beltwork/domain'
import type { GameCatalog } from '@beltwork/game-config'
import { eq, sql } from 'drizzle-orm'
import type { Tx } from '../db/client.js'
import { AdvisoryLockKey, advisoryTransactionLock } from '../db/advisory-locks.js'
import { asteroid, domainEvents, players, stations } from '../db/schema.js'
import { isOnMap } from '../infra/map-asteroids.js'
import { isActiveStation } from '../infra/station-activity.js'
import { mapRules, spawnDistances } from '../map/config.js'
import type { AppServices } from '../types/api.js'
import { WORLD_EVENT_SCOPE } from './domain-events/event-scope.js'

/**
 * The belt replenishment (roadmap item `P5-04`): every top-up brings the asteroids that are not
 * depleted up to `target_non_depleted_asteroids` of `gameconfig/map.json`, with the station scan
 * guarantee first when it is on, through `planAsteroidBeltTopUp` of `@beltwork/domain`. The world
 * bootstrap runs one, and the world-scoped event `world.asteroid_belt.top_up.v1` runs the others:
 * one row of it repeats every `top_up_interval_sec`, and a mining launch that depletes an asteroid,
 * or the creation or the return of a station while the guarantee is on, inserts a row that runs once, at once.
 */

/** Event type of the belt top-up, a world-scoped event. */
export const ASTEROID_BELT_TOP_UP_EVENT_TYPE = 'world.asteroid_belt.top_up.v1'

/**
 * The triggers of a top-up event row that runs once, with the row they name: `depletion` after a
 * launch reserved the last units of an asteroid, `station_created` after a station was created
 * while the station scan guarantee is on, `station_returned` after the player of a hidden station
 * came back while it is on. The one row that repeats has the trigger `schedule`.
 */
export type AsteroidBeltTopUpRequest =
  | { readonly trigger: 'depletion'; readonly asteroidId: string; readonly at: Date }
  | {
      readonly trigger: 'station_created' | 'station_returned'
      readonly stationId: string
      readonly at: Date
    }

/** What `topUpAsteroidBelt` needs: the database and the catalog. */
export type AsteroidBeltServices = Pick<AppServices, 'db' | 'catalog'>

/** Outcome of a top-up. */
export type AsteroidBeltReport = {
  /** `target_non_depleted_asteroids` of `gameconfig/map.json`. */
  target: number
  /** Asteroids that were not depleted before the top-up. */
  before: number
  /** Asteroids created by this top-up, those of the station scan guarantee included. */
  generated: number
  /** Asteroids of `generated` that the station scan guarantee placed. */
  guaranteed: number
  /** Stations still below the guarantee, because their range had no room left. */
  stationsShort: number
  /** Asteroids still missing from the target, because the world had no room left. */
  unplaced: number
}

/**
 * The seed of a top-up: the belt seed of the config and the top-up's instant, so a top-up that is
 * retried at the same `due_at` draws the same numbers.
 *
 * @param beltSeed `asteroid_spawn_rules.seed` of `gameconfig/map.json`.
 * @param at Instant of the top-up.
 * @returns `<belt seed>:<instant in milliseconds since the epoch>`.
 */
export function asteroidBeltTopUpSeed(beltSeed: string, at: Date): string {
  return `${beltSeed}:${String(at.getTime())}`
}

/**
 * Tops the belt up inside the caller's transaction. It first takes the `asteroidBeltTopUp`
 * advisory lock (`db/advisory-locks.ts`), so concurrent top-ups are serialized: two cannot both
 * see the belt below target and overfill it, and the second sees the asteroids of the first. It
 * reads the active stations (`isActiveStation`: a hidden one neither keeps asteroids away nor gets
 * the guarantee) and the asteroids of the map (`isOnMap`: a depleted one keeps its place only while
 * a rig is out for it) without a lock and inserts the new asteroids, dated at `at`. It locks no station and no asteroid row (ADR-0003, section 5). When the guarantee is off
 * and the belt is at or above target, it reads only the count and inserts nothing, so running it
 * again changes nothing.
 *
 * @param tx Transaction of the caller.
 * @param catalog Validated game catalog.
 * @param at Instant of the top-up: it seeds the placement and dates the new asteroids.
 * @returns What the top-up did.
 */
export async function topUpAsteroidBeltInTransaction(
  tx: Tx,
  catalog: GameCatalog,
  at: Date,
): Promise<AsteroidBeltReport> {
  const mapConfig = mapRules(catalog)
  const {
    targetNonDepletedAsteroids: target,
    seed,
    stationScanGuarantee,
  } = mapConfig.asteroidSpawnRules

  await tx.execute(advisoryTransactionLock(AdvisoryLockKey.asteroidBeltTopUp))

  const [{ count: before } = { count: 0 }] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(asteroid)
    .where(eq(asteroid.isDepleted, false))

  const report = { target, before, generated: 0, guaranteed: 0, stationsShort: 0, unplaced: 0 }
  if (stationScanGuarantee === null && before >= target) {
    return report
  }

  const asteroidRows = await tx
    .select({ x: asteroid.x, y: asteroid.y, isDepleted: asteroid.isDepleted })
    .from(asteroid)
    .where(isOnMap(tx))
  const stationRows = await tx
    .select({ id: stations.id, x: stations.x, y: stations.y })
    .from(stations)
    .innerJoin(players, eq(players.id, stations.playerId))
    .where(isActiveStation(at, mapConfig))

  const plan = planAsteroidBeltTopUp({
    seed: asteroidBeltTopUpSeed(seed, at),
    templates: catalog.config.asteroids.asteroid_templates,
    worldBounds: mapConfig.worldBounds,
    distances: spawnDistances(mapConfig),
    hubs: mapConfig.hubPoints,
    stations: stationRows.map((row) => ({ id: row.id, position: { x: row.x, y: row.y } })),
    asteroids: asteroidRows.map((row) => ({
      position: { x: row.x, y: row.y },
      isDepleted: row.isDepleted,
    })),
    targetNonDepleted: target,
    stationScanGuarantee,
  })

  if (plan.asteroids.length > 0) {
    await tx.insert(asteroid).values(
      plan.asteroids.map((generated) => ({
        templateId: generated.templateId,
        x: generated.position.x,
        y: generated.position.y,
        remainingUnits: generated.remainingUnits,
        seed: generated.seed,
        isDepleted: false,
        spawnedAt: at,
      })),
    )
  }

  return {
    ...report,
    generated: plan.asteroids.length,
    guaranteed: plan.guaranteed,
    stationsShort: plan.stationsShort,
    unplaced: plan.unplaced,
  }
}

/**
 * Tops the belt up in a transaction of its own (`topUpAsteroidBeltInTransaction`). The world
 * bootstrap and `npm run asteroids:generate` call it.
 *
 * @param services Database and catalog.
 * @param at Instant of the top-up: it seeds the placement and dates the new asteroids.
 * @returns What the top-up did.
 */
export function topUpAsteroidBelt(
  services: AsteroidBeltServices,
  at: Date,
): Promise<AsteroidBeltReport> {
  return services.db.transaction((tx) => topUpAsteroidBeltInTransaction(tx, services.catalog, at))
}

/**
 * One-line summary of a top-up, for command-line output.
 *
 * @param report Outcome of a top-up.
 * @returns For example `Asteroid belt: generated 12, non-depleted 200/200.`, with what the
 *   guarantee placed and what found no room when there is any.
 */
export function describeAsteroidBeltReport(report: AsteroidBeltReport): string {
  const after = report.before + report.generated
  const summary =
    report.generated === 0
      ? `Asteroid belt: nothing to generate, non-depleted ${String(report.before)}/${String(report.target)}.`
      : `Asteroid belt: generated ${String(report.generated)}, non-depleted ${String(after)}/${String(report.target)}.`
  const details = [
    report.guaranteed > 0 ? `${String(report.guaranteed)} for the station scan guarantee` : null,
    report.stationsShort > 0
      ? `${String(report.stationsShort)} stations short of the guarantee`
      : null,
    report.unplaced > 0 ? `${String(report.unplaced)} found no room` : null,
  ].filter((detail) => detail !== null)
  return details.length === 0 ? summary : `${summary} (${details.join(', ')}.)`
}

/** What `ensureAsteroidBeltTopUpScheduled` needs: the database. */
export type AsteroidBeltScheduleServices = Pick<AppServices, 'db'>

/** Outcome of `ensureAsteroidBeltTopUpScheduled`. */
export type AsteroidBeltScheduleReport = {
  /** Whether this run created the repeating top-up event, or found it. */
  topUpEvent: 'created' | 'existing'
}

/**
 * Creates the repeating row of the top-up event if it is missing, due at once (the database time),
 * with the payload `{ "trigger": "schedule" }`. A step of the world bootstrap. Its
 * `idempotency_key` is the event type, so the unique index keeps the world at one such row when
 * two runs overlap, and it never moves an existing row.
 *
 * @param services Database.
 * @returns What it created.
 */
export async function ensureAsteroidBeltTopUpScheduled(
  services: AsteroidBeltScheduleServices,
): Promise<AsteroidBeltScheduleReport> {
  const created = await services.db
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: ASTEROID_BELT_TOP_UP_EVENT_TYPE,
      payloadJson: { trigger: 'schedule' },
      idempotencyKey: ASTEROID_BELT_TOP_UP_EVENT_TYPE,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
    .returning({ id: domainEvents.id })
  return { topUpEvent: created.length > 0 ? 'created' : 'existing' }
}

/**
 * One-line summary of the schedule step, for command-line output.
 *
 * @param report Outcome of `ensureAsteroidBeltTopUpScheduled`.
 * @returns For example `Asteroid belt: scheduled the top-up event.`
 */
export function describeAsteroidBeltScheduleReport(report: AsteroidBeltScheduleReport): string {
  return report.topUpEvent === 'created'
    ? 'Asteroid belt: scheduled the top-up event.'
    : 'Asteroid belt: nothing to schedule, the top-up event exists.'
}

/**
 * Asks for a top-up at `at`: inserts a row of the top-up event that runs once, due at `at`. Its
 * key names the trigger, the row and the instant, and an insert of the same key does nothing, so a
 * command that is retried asks once. The row is new, so the insert waits for no lock, and the
 * caller may hold a station lock and an asteroid lock (ADR-0003, section 5); the top-up itself runs
 * later, in the worker, without them.
 *
 * @param tx Transaction of the command that triggers the top-up.
 * @param request The trigger, the asteroid or station, and the instant of the command.
 */
export async function requestAsteroidBeltTopUp(
  tx: Tx,
  request: AsteroidBeltTopUpRequest,
): Promise<void> {
  const [subjectId, payloadJson] =
    request.trigger === 'depletion'
      ? [request.asteroidId, { trigger: request.trigger, asteroid_id: request.asteroidId }]
      : [request.stationId, { trigger: request.trigger, station_id: request.stationId }]
  await tx
    .insert(domainEvents)
    .values({
      ...WORLD_EVENT_SCOPE,
      eventType: ASTEROID_BELT_TOP_UP_EVENT_TYPE,
      payloadJson,
      idempotencyKey: `${ASTEROID_BELT_TOP_UP_EVENT_TYPE}:${request.trigger}:${subjectId}:${String(request.at.getTime())}`,
      dueAt: request.at,
    })
    .onConflictDoNothing({ target: domainEvents.idempotencyKey })
}
