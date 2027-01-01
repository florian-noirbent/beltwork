import type { ChatMessage, HelpResponse, RouteContract } from '@beltwork/contracts'
import type { GameView } from '../game/view.js'
import type {
  AiCallRecord,
  BotActionRecord,
  BotSessionRecorder,
  GameApi,
  LanguageModel,
  LanguageModelRequest,
  LanguageModelResult,
  Random01,
  SessionTimer,
} from '../ports.js'
import { AT, building, hoursLater, rigTrip } from './fixtures.js'

/** 0.5 makes no mistake of a profile that makes few. */
export function constantRandom(value = 0.5): Random01 {
  return () => value
}

/** Mulberry32. */
export function seededRandom(seed: number): Random01 {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
}

export function memoryRecorder(): BotSessionRecorder & {
  readonly actions: BotActionRecord[]
  readonly calls: AiCallRecord[]
} {
  const actions: BotActionRecord[] = []
  const calls: AiCallRecord[] = []
  return {
    actions,
    calls,
    action(record) {
      actions.push(record)
      return Promise.resolve()
    },
    aiCall(record) {
      calls.push(record)
      return Promise.resolve()
    },
  }
}

/** Sleeps end at once. After `stopAfter` of them, the process is stopping. */
export function fakeTimer({ stopAfter = Infinity } = {}): SessionTimer & {
  readonly sleeps: number[]
  advance(ms: number): void
} {
  let now = AT
  const sleeps: number[] = []
  return {
    sleeps,
    now: () => now,
    advance(ms) {
      now += ms
    },
    sleepUntil(at) {
      sleeps.push(at)
      if (sleeps.length > stopAfter) {
        return Promise.resolve(false)
      }
      now = Math.max(now, at)
      return Promise.resolve(true)
    },
  }
}

interface SentCommand {
  readonly route: string
  readonly params: Readonly<Record<string, string>>
  readonly body: Readonly<Record<string, unknown>>
}

/** Replaces the answer of the fake game, or an error that it throws. */
type Override = { readonly status: number; readonly error: string } | Error

/**
 * A game API over one view. A command changes the view only as much as a session needs to go on.
 */
export class FakeGame implements GameApi {
  readonly commands: SentCommand[] = []
  /** By `METHOD /path`, used until deleted. */
  readonly overrides = new Map<string, Override>()
  /** Oldest first. */
  chat: ChatMessage[] = []
  /** Newest first. */
  journal: string[] = []
  /** What the player may ask for. */
  helpOptions: HelpResponse['options'] = []
  view: GameView

  constructor(view: GameView) {
    this.view = view
  }

  /** Scans left out. */
  get routes(): string[] {
    return this.commands
      .map(({ route }) => route)
      .filter((route) => route !== 'POST /v1/asteroids/:id/scan')
  }

  request: GameApi['request'] = (route, inputs) => {
    const answer = this.#answer(route, inputs as Partial<SentCommand> & { query?: unknown })
    return answer instanceof Error
      ? Promise.reject(answer)
      : // The fake builds the bodies that the contract of each route declares.
        Promise.resolve(answer as never)
  }

  #answer(
    contract: RouteContract,
    { params = {}, body = {}, query = {} }: Partial<SentCommand> & { query?: unknown },
  ): { readonly status: number; readonly body: unknown } | Error {
    const route = `${contract.method} ${contract.path}`
    if (contract.method !== 'GET') {
      this.commands.push({ route, params, body })
    }
    const override = this.overrides.get(route)
    if (override !== undefined) {
      return override instanceof Error
        ? override
        : { status: override.status, body: { error: override.error } }
    }
    const ok = (answer: unknown) => ({ status: 200, body: answer })
    const { station } = this.view
    const change = (next: Partial<typeof station>) => {
      this.view = { ...this.view, station: { ...station, ...next } }
      return ok(this.view.station)
    }
    switch (route) {
      case 'GET /v1/station':
        return ok(station)
      case 'GET /v1/map':
        return ok(this.view.map)
      case 'GET /v1/hubs':
        return ok(this.view.hubs)
      case 'GET /v1/wallet':
        return ok(this.view.wallet)
      case 'GET /v1/trade/trips':
        return ok({ trips: this.view.trips })
      case 'GET /v1/contracts':
        return this.view.contracts === null
          ? { status: 404, body: { error: 'contract_week_not_found' } }
          : ok(this.view.contracts)
      case 'GET /v1/help':
      case 'POST /v1/help/request':
        return ok({
          belt_reputation: 0,
          options: this.helpOptions,
          request: null,
          next_request_at: null,
          requests_left: 0,
          incoming: [],
        })
      case 'POST /v1/help/requests/:id/send':
        return ok({})
      case 'GET /v1/journal/events':
        return ok(this.#journalPage((query as { cursor?: string }).cursor))
      case 'POST /v1/station/buildings':
        return change({
          buildings: [
            ...station.buildings,
            building(String(body.building_type), 0, {
              status: 'constructing',
              slot_index: Number(body.slot_index),
            }),
          ],
        })
      case 'PATCH /v1/station/buildings/:buildingId':
        return change({
          buildings: station.buildings.map((entry) =>
            entry.id === params.buildingId ? { ...entry, status: 'upgrading' } : entry,
          ),
        })
      case 'POST /v1/station/inventory/discard':
        return change({
          inventory: station.inventory.map((item) =>
            item.resource_key === body.resource_key
              ? { ...item, amount: item.amount - Number(body.amount) }
              : item,
          ),
        })
      case 'DELETE /v1/station/buildings/:buildingId/production':
        return change({
          buildings: station.buildings.map((entry) =>
            entry.id === params.buildingId ? { ...entry, factory_job: null } : entry,
          ),
        })
      case 'PUT /v1/station/course':
        return change({
          course: {
            to_x: Number(body.x),
            to_y: Number(body.y),
            speed_units_per_hour: 4,
            started_at: hoursLater(0),
          },
        })
      case 'POST /v1/mining/operations':
        return change({
          active_mining_operations: [
            ...station.active_mining_operations,
            rigTrip(String(body.asteroid_id), 200),
          ],
        })
      case 'POST /v1/asteroids/:id/scan':
        return this.#scan(String(params.id))
      case 'POST /v1/trade/trips':
        return this.#tripTo(body)
      case 'GET /v1/chat/messages':
        return ok({ messages: this.chat, has_more: false, blocked_players: [] })
      case 'POST /v1/chat/messages':
        return ok({ message: this.#say(String(body.body)) })
      default:
        return contract.method === 'PUT' ? change({}) : new Error(`the fake has no ${route}`)
    }
  }

  #journalPage(cursor = '0') {
    const start = Number(cursor)
    const end = start + 20
    return {
      events: this.journal.slice(start, end).map((description, index) => ({
        id: `event-${String(start + index)}`,
        event_type: 'test',
        importance: 'info',
        description,
        occurred_at: hoursLater(-1),
      })),
      next_cursor: end < this.journal.length ? String(end) : null,
    }
  }

  #scan(id: string) {
    const asteroids = this.view.map.asteroids.map((entry) =>
      entry.id !== id
        ? entry
        : {
            template_id: 'common_chondrite',
            scanned_remaining_units: 5000,
            composition: { metals: 1 },
            ...entry,
            is_scanned: true as const,
            scanned_at: hoursLater(0),
          },
    )
    this.view = { ...this.view, map: { ...this.view.map, asteroids } }
    const found = asteroids.find((entry) => entry.id === id)
    return {
      status: 200,
      body: {
        asteroid_id: id,
        scanned: true,
        remaining_units: found?.is_scanned === true ? found.scanned_remaining_units : 0,
        scanned_at: hoursLater(0),
      },
    }
  }

  #tripTo(body: Readonly<Record<string, unknown>>) {
    const trip = {
      id: `trip-${String(this.view.trips.length)}`,
      destination: 'hub' as const,
      hub_id: String(body.hub_id),
      phase: 'outbound' as const,
      launched_at: hoursLater(0),
      arrive_at: hoursLater(1),
      return_at: hoursLater(2),
      transit_credits: 0,
      lines: [],
    }
    const sent = new Map<string, number>()
    for (const line of body.lines as {
      side: string
      quantity: number
      resource_id?: string
      contract_id?: string
    }[]) {
      const resource =
        line.resource_id ??
        this.view.contracts?.contracts.find(({ id }) => id === line.contract_id)?.resource_id
      if (resource !== undefined && line.side !== 'purchase') {
        sent.set(resource, line.quantity)
      }
    }
    const { station, trips } = this.view
    const inventory = station.inventory.map(({ resource_key, amount }) => ({
      resource_key,
      amount: amount - (sent.get(resource_key) ?? 0),
    }))
    this.view = { ...this.view, station: { ...station, inventory }, trips: [...trips, trip] }
    return { status: 200, body: { trip, wallet: this.view.wallet } }
  }

  #say(body: string): ChatMessage {
    const message = {
      id: (this.chat.at(-1)?.id ?? 0) + 1,
      author_id: null,
      author_name: 'Bot',
      body,
      sent_at: hoursLater(0),
      is_own: true,
    }
    this.chat.push(message)
    return message
  }
}

/** Gives its answers in turn, the last one again and again. */
export function scriptedModel(
  ...answers: readonly (string | LanguageModelResult | Error)[]
): LanguageModel & { readonly requests: LanguageModelRequest[] } {
  const requests: LanguageModelRequest[] = []
  return {
    name: 'scripted/model',
    requests,
    complete(request) {
      const answer = answers[Math.min(requests.length, answers.length - 1)] ?? ''
      requests.push(request)
      if (answer instanceof Error) {
        return Promise.reject(answer)
      }
      return Promise.resolve(
        typeof answer === 'string'
          ? {
              kind: 'answer',
              text: answer,
              usage: { inputTokens: 10, cachedInputTokens: 5, outputTokens: 2 },
            }
          : answer,
      )
    },
  }
}
