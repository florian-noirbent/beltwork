import type { HelpOption, HelpResponse, SendHelpResponse } from '@beltwork/contracts'
import {
  commitHelpTrip,
  dailyPeriod,
  distanceUnits,
  drawHelpCrates,
  helpReputation,
  launchedCraft,
  helpRequestExpiresAt,
  stationPositionAt,
  stationTier,
  travelDurationMs,
  type HelpTrip,
  type StationState,
} from '@beltwork/domain'
import { and, asc, desc, eq, gte, isNotNull, isNull } from 'drizzle-orm'
import { createHash, randomUUID } from 'node:crypto'
import {
  settleStationOfPlayerIdempotently,
  type IdempotentRequest,
} from '../application/idempotent-command.js'
import { helpAnsweredJournalRecord, helpSentJournalRecord } from '../application/help-journal.js'
import { settleStationOfPlayer, type StationCommand } from '../application/settle-station.js'
import { toHelpTripResponse } from '../application/trade/trade-responses.js'
import type { Tx } from '../db/client.js'
import { helpRequests, players, stations } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import {
  isOpenHelpRequest,
  openHelpRequestColumns,
  toOpenHelpRequest,
} from '../infra/open-help-request.js'
import { stationPlaceColumns, storedStationPositionAt } from '../infra/station-position.js'
import type { AppServices } from '../types/api.js'
import { playerReputations } from './contract.service.js'
import { idempotentSettleDeps, settleStationDeps } from './station-settlement.js'

/** The help crates that players send each other (ADR-0023). */

type HelpErrorCode =
  | 'station_not_found'
  | 'help_request_not_found'
  | 'help_already_requested'
  | 'help_not_ready'
  | 'help_option_not_offered'
  | 'own_help_request'

class HelpError extends ApiError<HelpErrorCode> {}

export async function getHelp(services: AppServices, playerId: string): Promise<HelpResponse> {
  const now = services.clock.now()
  const help = await settleStationOfPlayer(
    settleStationDeps(services),
    { playerId, effectiveAt: now.getTime(), trigger: 'read' },
    (tx, { state }) => readHelp(services, tx, state),
  )
  return found(help)
}

export async function createHelpRequest(
  services: AppServices,
  playerId: string,
  optionId: string,
): Promise<HelpResponse> {
  const now = services.clock.now()
  const help = await settleStationOfPlayer(
    settleStationDeps(services),
    { playerId, effectiveAt: now.getTime(), trigger: 'command' },
    async (tx, { state }) => {
      const before = await readHelp(services, tx, state)
      if (before.request !== null) {
        throw new HelpError('help_already_requested')
      }
      if (before.next_request_at !== null) {
        throw new HelpError('help_not_ready')
      }
      const option = before.options.find(({ id }) => id === optionId)
      if (option === undefined) {
        throw new HelpError('help_option_not_offered')
      }
      const { resources, reputation } = option
      await tx.insert(helpRequests).values({
        playerId,
        resources,
        reputation,
        requestedAt: new Date(state.lastSimulatedAt),
        expiresAt: new Date(
          helpRequestExpiresAt(state.lastSimulatedAt, services.catalog.config.help),
        ),
      })
      await markStationChanged(tx, state.id, state.lastSimulatedAt)
      return readHelp(services, tx, state)
    },
  )
  return found(help)
}

export async function withdrawHelpRequest(
  services: AppServices,
  playerId: string,
): Promise<HelpResponse> {
  const now = services.clock.now()
  const help = await settleStationOfPlayer(
    settleStationDeps(services),
    { playerId, effectiveAt: now.getTime(), trigger: 'command' },
    async (tx, { state }) => {
      const withdrawn = await tx
        .delete(helpRequests)
        .where(and(eq(helpRequests.playerId, playerId), isOpenHelpRequest(state.lastSimulatedAt)))
      if (withdrawn.rowCount === 0) {
        throw new HelpError('help_request_not_found')
      }
      await markStationChanged(tx, state.id, state.lastSimulatedAt)
      return readHelp(services, tx, state)
    },
  )
  return found(help)
}

/**
 * For a change of the station's help request. The write is what matters: `GET /v1/map/ships` finds
 * the changed stations by it, and a settle that changes nothing writes none.
 */
async function markStationChanged(tx: Tx, stationId: string, at: number): Promise<void> {
  await tx
    .update(stations)
    .set({ updatedAt: new Date(at) })
    .where(eq(stations.id, stationId))
}

function found(help: HelpResponse | null): HelpResponse {
  if (help === null) {
    throw new HelpError('station_not_found')
  }
  return help
}

async function readHelp(services: AppServices, tx: Tx, state: StationState): Promise<HelpResponse> {
  const { playerId, lastSimulatedAt: at } = state
  const [request] = await tx
    .select(openHelpRequestColumns)
    .from(helpRequests)
    .where(and(eq(helpRequests.playerId, playerId), isOpenHelpRequest(at)))
  const { requests_per_day: perDay, reset_hour_utc: resetHour } = services.catalog.config.help
  const day = dailyPeriod(at, resetHour)
  const requestsLeft = Math.max(0, perDay - (await countRequestsSince(tx, playerId, day.startsAt)))
  const canAsk = request === undefined && requestsLeft > 0
  const incoming = await tx
    .select({
      id: helpRequests.id,
      resources: helpRequests.resources,
      reputation: helpRequests.reputation,
      senderName: players.displayName,
      arriveAt: helpRequests.arriveAt,
    })
    .from(helpRequests)
    .leftJoin(players, eq(players.id, helpRequests.senderPlayerId))
    .where(
      and(
        eq(helpRequests.playerId, playerId),
        isNotNull(helpRequests.sentAt),
        isNull(helpRequests.receivedAt),
      ),
    )
    .orderBy(asc(helpRequests.arriveAt), asc(helpRequests.id))
  const reputation = await playerReputations(services).find(tx, playerId)
  return {
    belt_reputation: reputation.belt,
    options: canAsk
      ? helpOptions(services, state, (await readLastRequestId(tx, playerId)) ?? 'first')
      : [],
    request: request === undefined ? null : toOpenHelpRequest(request),
    next_request_at: request === undefined && !canAsk ? new Date(day.endsAt).toISOString() : null,
    requests_left: requestsLeft,
    incoming: incoming.flatMap(({ senderName, arriveAt, ...crate }) =>
      arriveAt === null
        ? []
        : [{ ...crate, sender_name: senderName, arrive_at: arriveAt.toISOString() }],
    ),
  }
}

/** A withdrawn request is deleted, so it does not count. */
function countRequestsSince(tx: Tx, playerId: string, since: number): Promise<number> {
  return tx.$count(
    helpRequests,
    and(eq(helpRequests.playerId, playerId), gte(helpRequests.requestedAt, new Date(since))),
  )
}

async function readLastRequestId(tx: Tx, playerId: string): Promise<string | null> {
  const [last] = await tx
    .select({ id: helpRequests.id })
    .from(helpRequests)
    .where(eq(helpRequests.playerId, playerId))
    .orderBy(desc(helpRequests.requestedAt), desc(helpRequests.id))
    .limit(1)
  return last?.id ?? null
}

/**
 * The same crates until a request is answered or expires, or the station reaches another tier, so a
 * player cannot draw again by asking and withdrawing.
 */
function helpOptions(
  { catalog }: Pick<AppServices, 'catalog'>,
  state: StationState,
  round: string,
): HelpOption[] {
  const { help, buildings, resources } = catalog.config
  const tier = stationTier(state.buildings, buildings.station_tiers)
  const crates = drawHelpCrates(
    help,
    tier,
    new Map(resources.resources.map((row) => [row.id, row.base_value_credits])),
    seededRandom01(`${state.playerId}:${round}:${String(tier)}`),
  )
  return crates.map((crate) => {
    const lines = crate.lines.map(({ resourceId, quantity }) => ({
      resource_key: resourceId,
      amount: quantity,
    }))
    return {
      id: sha256(`${round}:${JSON.stringify(lines)}`)
        .toString('hex')
        .slice(0, 16),
      resources: lines,
      reputation: helpReputation(crate, help),
    }
  })
}

function sha256(text: string): Buffer {
  return createHash('sha256').update(text).digest()
}

function seededRandom01(seed: string): () => number {
  let draws = 0
  return () => {
    draws += 1
    return sha256(`${seed}:${String(draws)}`).readUInt32BE() / 2 ** 32
  }
}

type OpenRequest = {
  readonly id: string
  readonly playerId: string
  readonly stationId: string
  readonly place: Parameters<typeof storedStationPositionAt>[0]
  readonly resources: readonly { resource_key: string; amount: number }[]
  readonly reputation: number
  readonly expiresAt: Date
}

async function readOpenRequest(tx: Tx, requestId: string, at: number): Promise<OpenRequest | null> {
  const [row] = await tx
    .select({
      id: helpRequests.id,
      playerId: stations.playerId,
      stationId: stations.id,
      place: stationPlaceColumns,
      resources: helpRequests.resources,
      reputation: helpRequests.reputation,
      expiresAt: helpRequests.expiresAt,
    })
    .from(helpRequests)
    .innerJoin(stations, eq(stations.playerId, helpRequests.playerId))
    .where(and(eq(helpRequests.id, requestId), isOpenHelpRequest(at)))
  return row ?? null
}

/**
 * Sends the crate of another player's request with a freighter of the caller. It locks both stations
 * but settles only the caller's. The receiver's next settle finds the crate, and its wake event is
 * moved forward to the arrival.
 */
export async function sendHelp(
  services: AppServices,
  playerId: string,
  requestId: string,
  idempotency: IdempotentRequest<SendHelpResponse> | null,
): Promise<SendHelpResponse> {
  const { catalog } = services
  const reputations = playerReputations(services)
  const now = services.clock.now().getTime()
  let sent: { trip: HelpTrip; request: OpenRequest } | null = null

  const response = await settleStationOfPlayerIdempotently(
    idempotentSettleDeps(services),
    {
      playerId,
      effectiveAt: now,
      trigger: 'command',
      idempotency,
      lockStations: async (tx, ownStationId) => {
        const receiver = await readOpenRequest(tx, requestId, now)
        const stationIds = new Set([ownStationId, ...(receiver ? [receiver.stationId] : [])])
        for (const stationId of [...stationIds].sort()) {
          await services.stationTransactions.lockStation(tx, stationId)
        }
      },
      prepareCommand: async (tx): Promise<StationCommand> => {
        // Again, now that the lock of the receiver is held.
        const request = await readOpenRequest(tx, requestId, now)
        return (state, at) => {
          // A settle may run a little later than the clock said.
          if (request === null || request.expiresAt.getTime() <= at) {
            throw new HelpError('help_request_not_found')
          }
          if (request.playerId === playerId) {
            throw new HelpError('own_help_request')
          }
          const target = storedStationPositionAt(request.place, at)
          const craft = launchedCraft(
            services.tradeDock.freighter,
            state,
            at,
            services.stationRules.vip,
          )
          const result = commitHelpTrip(
            state,
            at,
            {
              id: randomUUID(),
              helpRequestId: request.id,
              target,
              legMs: travelDurationMs(
                distanceUnits(stationPositionAt(state, at), target),
                craft.moveSpeedUnitsPerMin,
              ),
              lines: request.resources.map(({ resource_key, amount }) => ({
                resourceId: resource_key,
                quantity: amount,
              })),
            },
            services.tradeDock,
          )
          if (!result.ok) {
            throw new ApiError(result.refusal.code)
          }
          sent = { trip: result.trip, request }
          return result.state
        }
      },
    },
    async (tx, { state }) => {
      if (sent === null) {
        throw new Error('the help commit has not run')
      }
      const { trip, request } = sent
      await tx
        .update(helpRequests)
        .set({
          senderPlayerId: playerId,
          sentAt: new Date(trip.launchedAt),
          arriveAt: new Date(trip.arriveAt),
        })
        .where(eq(helpRequests.id, request.id))
      await markStationChanged(tx, request.stationId, trip.launchedAt)
      await services.stationWakeSchedule.scheduleNoLaterThan(tx, request.stationId, trip.arriveAt)
      const [receiver, sender] = await Promise.all([
        readDisplayName(tx, request.playerId),
        readDisplayName(tx, playerId),
      ])
      await services.stationJournal.append(tx, state, [
        helpSentJournalRecord(trip, receiver, request.reputation, catalog),
      ])
      await services.stationJournal.append(
        tx,
        { id: request.stationId, playerId: request.playerId },
        [helpAnsweredJournalRecord(trip, sender, catalog)],
      )
      await reputations.add(tx, 'belt', [{ playerId, points: request.reputation }])
      const { belt } = await reputations.find(tx, playerId)
      return {
        trip: toHelpTripResponse(trip),
        reputation: request.reputation,
        belt_reputation: belt,
      }
    },
  )
  if (response === null) {
    throw new HelpError('station_not_found')
  }
  return response
}

async function readDisplayName(tx: Tx, playerId: string): Promise<string> {
  const [player] = await tx
    .select({ name: players.displayName })
    .from(players)
    .where(eq(players.id, playerId))
  if (player === undefined) {
    throw new Error(`the player ${playerId} of a locked station has no row`)
  }
  return player.name
}
