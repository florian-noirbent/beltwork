import type { BotProfileConfig, BotStrategy } from '@beltwork/game-config'
import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { gameRules, type StationLack } from '../game/rules.js'
import {
  asteroid,
  building,
  commodity,
  contract,
  contractWeek,
  hoursLater,
  hub,
  job,
  profileWith,
  purchaseTrip,
  strategyWith,
  viewWith,
  type ViewOptions,
} from '../test-support/fixtures.js'
import { constantRandom, FakeGame, fakeTimer, memoryRecorder } from '../test-support/session.js'
import { act, type PlayContext } from './act.js'
import { Actions } from './actions.js'

const catalog = await loadGameCatalog()
const rules = gameRules(catalog)

const LAUNCH = 'POST /v1/mining/operations'
const SCAN = 'POST /v1/asteroids/:id/scan'
const TRIP = 'POST /v1/trade/trips'
const UPGRADE = 'PATCH /v1/station/buildings/:buildingId'
const BUILD = 'POST /v1/station/buildings'
const COURSE = 'PUT /v1/station/course'
const DISCARD = 'POST /v1/station/inventory/discard'
const PRODUCE = 'PUT /v1/station/buildings/:buildingId/production'
const STOP = 'DELETE /v1/station/buildings/:buildingId/production'

function setUp(
  options: ViewOptions,
  {
    strategy = {},
    profile = {},
    random = 0.5,
  }: {
    strategy?: Partial<BotStrategy>
    profile?: Partial<BotProfileConfig>
    random?: number
  } = {},
) {
  const game = new FakeGame(viewWith(options))
  const recorder = memoryRecorder()
  const timer = fakeTimer()
  const source = constantRandom(random)
  const bot = profileWith(catalog, profile)
  const context: PlayContext = {
    api: game,
    rules,
    profile: bot,
    strategy: strategyWith(strategy),
    fallback: strategyWith(),
    actions: new Actions(recorder, timer, source, bot.mistake_permille),
    timer,
    random: source,
    lacks: new Set<StationLack>(),
  }
  /** What was recorded: kind, outcome and code. */
  const records = () => recorder.actions.map(({ kind, outcome, code }) => [kind, outcome, code])
  return { game, recorder, context, records }
}

const metal = asteroid('metal', { metals: 1 })
const mineMetals = { mine: ['metals'] }

describe('act', () => {
  it('scans what it does not know, then sends a rig there', async () => {
    const { game, context, records } = setUp(
      {
        asteroids: [
          {
            id: 'new',
            x: 100,
            y: 0,
            positioned_at: hoursLater(0),
            drift: { x: 0, y: 0 },
            occupied_until: null,
            is_scanned: false,
            in_scan_range: true,
          },
        ],
      },
      { strategy: mineMetals },
    )
    await act(context)
    expect(game.commands).toEqual([
      { route: SCAN, params: { id: 'new' }, body: {} },
      { route: LAUNCH, params: {}, body: { asteroid_id: 'new' } },
    ])
    expect(records()).toEqual([
      ['scan', 'ok', null],
      ['launch_rig', 'ok', null],
    ])
  })

  it('scans an asteroid again before mining it on old knowledge', async () => {
    const old = asteroid('metal', { metals: 1 }, { scanned_at: hoursLater(-48) })
    const { game, context } = setUp({ asteroids: [old] }, { strategy: mineMetals })
    await act(context)
    expect(game.commands.map(({ route }) => route)).toEqual([SCAN, LAUNCH])
  })

  it('sends every free rig, and stops at the first refusal', async () => {
    const more = ['second', 'third'].map((id) => asteroid(id, { metals: 1 }))
    const options = { asteroids: [metal, ...more], rigs: 3 }
    const free = setUp(options, { strategy: mineMetals })
    await act(free.context)
    expect(free.game.routes).toEqual([LAUNCH, LAUNCH, LAUNCH])

    const refused = setUp(options, { strategy: mineMetals })
    refused.game.overrides.set(LAUNCH, { status: 409, error: 'insufficient_power' })
    await act(refused.context)
    expect(refused.records()).toEqual([['launch_rig', 'refused', 'insufficient_power']])
    // The next look builds what the refusal showed to be missing.
    expect([...refused.context.lacks]).toEqual(['power'])
  })

  it.each(['asteroid_exhausted', 'asteroid_has_rig'])(
    'tries another asteroid on %s',
    async (error) => {
      const { game, context } = setUp(
        { asteroids: [metal, asteroid('other', { metals: 1 }, { x: 900 })] },
        { strategy: mineMetals },
      )
      game.overrides.set(LAUNCH, { status: 409, error })
      await act(context)
      expect(game.commands.map(({ body }) => body.asteroid_id)).toEqual(['metal', 'other'])
    },
  )

  it('leaves the rigs in their dock while the storage is high, and says so once', async () => {
    const { game, context, records } = setUp(
      { asteroids: [metal], storageShare: 0.9 },
      { strategy: mineMetals },
    )
    await act(context)
    await act(context)
    expect(game.commands).toEqual([])
    // Nothing sells either, so the second look wants more room, for which it lacks the goods.
    expect(records()).toEqual([
      ['launch_rig', 'skipped', 'storage_high'],
      ['upgrade', 'skipped', 'insufficient_resources'],
    ])
    expect([...context.lacks]).toEqual(['storage'])
  })

  it('throws goods away when nothing sells and the storage is high', async () => {
    const full = { inventory: { water: 300_000 }, storageShare: 0.9 }
    const { game, context, records } = setUp(full)
    await act(context)
    expect(game.commands).toEqual([
      { route: DISCARD, params: {}, body: { resource_key: 'water', amount: 200_001 } },
    ])
    expect(records()).toContainEqual(['discard', 'ok', null])
  })

  it('waits for its freighters before it throws goods away, unless the station is over capacity', async () => {
    const away = {
      inventory: { water: 300_000 },
      storageShare: 0.9,
      trips: [purchaseTrip('metals', 1)],
    }
    const waiting = setUp(away)
    await act(waiting.context)
    expect(waiting.game.commands).toEqual([])

    const storage = { used_cm3: 11, capacity_cm3: 10, over_capacity: true }
    const over = setUp({ ...away, status: { storage } })
    await act(over.context)
    expect(over.game.routes).toEqual([DISCARD])
  })

  it('starts the next level, and not a second one while it runs', async () => {
    const strategy = {
      build: [
        { building: 'storage', level: 2 },
        { building: 'trade_dock', level: 1 },
      ],
    }
    const inventory = { metals: 1000, conductors: 1000, carbon_materials: 1000 }
    const { game, context, recorder } = setUp({ inventory }, { strategy })
    context.lacks.add('storage')
    await act(context)
    await act(context)
    expect(game.commands).toEqual([
      { route: UPGRADE, params: { buildingId: 'building-storage' }, body: { action: 'upgrade' } },
    ])
    expect(recorder.actions[0]).toMatchObject({
      kind: 'upgrade',
      reason: 'the station lacks storage',
      detail: { building: 'storage', level: 2 },
    })
    expect(context.lacks.size).toBe(0)
  })

  it('places a new building in a free slot, picked at random', async () => {
    const { game, context } = setUp(
      { inventory: { metals: 100, conductors: 100, carbon_materials: 100 } },
      { strategy: { build: [{ building: 'trade_dock', level: 1 }] }, random: 0.999 },
    )
    await act(context)
    expect(game.commands).toEqual([
      { route: BUILD, params: {}, body: { building_type: 'trade_dock', slot_index: 10 } },
    ])
  })

  it('waits for the cost of the next level, and notes what is missing once', async () => {
    const { game, context, recorder } = setUp(
      { inventory: { metals: 70 } },
      { strategy: { build: [{ building: 'trade_dock', level: 1 }] } },
    )
    await act(context)
    await act(context)
    expect(game.commands).toEqual([])
    expect(recorder.actions.filter(({ kind }) => kind === 'build')).toMatchObject([
      {
        outcome: 'skipped',
        code: 'insufficient_resources',
        detail: { missing: { conductors: 10, carbon_materials: 30 } },
      },
    ])
  })

  it('gives a factory the job that the strategy asks for', async () => {
    const { game, context } = setUp(
      { levels: { refinery: 1, life_support: 1 }, inventory: { metals: 500 } },
      { strategy: { produce: [{ resource: 'metal_plates', units: 60 }] } },
    )
    await act(context)
    expect(game.commands).toEqual([
      {
        route: PRODUCE,
        params: { buildingId: 'building-refinery' },
        body: { blueprint_id: 'refine_metal_plates', mode: 'batch', batch_count: 10 },
      },
    ])
  })

  it('stops a useless job before it starts another, and starts none when the stop fails', async () => {
    const options = {
      buildings: [building('refinery', 2, { factory_job: job('refine_wire_spools') })],
      inventory: { metals: 1000 },
    }
    const strategy = { produce: [{ resource: 'metal_plates', units: 60 }] }
    const { game, context, records } = setUp(options, { strategy })
    await act(context)
    expect(game.routes).toEqual([STOP, PRODUCE])
    expect(records().slice(0, 2)).toEqual([
      ['stop_job', 'ok', null],
      ['start_job', 'ok', null],
    ])

    const refused = setUp(options, { strategy })
    refused.game.overrides.set(STOP, { status: 404, error: 'factory_job_not_found' })
    await act(refused.context)
    expect(refused.game.routes).toEqual([STOP])
  })

  it('delivers before it trades, one freighter each', async () => {
    const { game, context } = setUp(
      {
        inventory: { rig_kits: 100, metals: 400 },
        hubs: [hub('ares_depot', [commodity('metals', 200)])],
        freighters: 2,
        contracts: contractWeek([contract('rig_kits')]),
      },
      { strategy: { deliver: ['rig_kits'], sell: [{ resource: 'metals', keep: 0 }] } },
    )
    await act(context)
    expect(game.commands.map(({ body }) => body)).toMatchObject([
      {
        destination: 'cycler',
        lines: [{ side: 'deliver', contract_id: 'contract-rig_kits', quantity: 100 }],
      },
      { hub_id: 'ares_depot', lines: [{ resource_id: 'metals', side: 'sale', quantity: 400 }] },
    ])
  })

  it('hauls only when the strategy says so', async () => {
    const hubs = [hub('cheap', [commodity('water', 100)]), hub('dear', [commodity('water', 200)])]
    const home = setUp({ hubs })
    await act(home.context)
    expect(home.game.commands).toEqual([])
    const hauler = setUp({ hubs }, { strategy: { haul: true } })
    await act(hauler.context)
    expect(hauler.game.commands).toMatchObject([
      { route: TRIP, body: { hub_id: 'cheap', lines: [{ side: 'purchase', quantity: 500 }] } },
    ])
  })

  it('forgets an action as often as its profile says, but never a scan', async () => {
    const { game, context, records } = setUp(
      {
        asteroids: [
          {
            id: 'new',
            x: 100,
            y: 0,
            positioned_at: hoursLater(0),
            drift: { x: 0, y: 0 },
            occupied_until: null,
            is_scanned: false,
            in_scan_range: true,
          },
        ],
      },
      { strategy: mineMetals, profile: { mistake_permille: 501 } },
    )
    await act(context)
    expect(game.commands.map(({ route }) => route)).toEqual([SCAN])
    expect(records()).toEqual([
      ['scan', 'ok', null],
      ['launch_rig', 'skipped', 'mistake'],
    ])
  })

  it.each([
    ['a rate limit', { status: 429, error: 'rate_limited' }, 'refused', 'rate_limited'],
    ['a lost request', new Error('socket hang up'), 'error', 'request_failed'],
  ])('sends nothing more in this look after %s', async (_name, override, outcome, code) => {
    const { game, context, records } = setUp(
      {
        buildings: [building('storage', 1), building('mining_docks', 1)],
        inventory: { metals: 1000, carbon_materials: 1000 },
        asteroids: [metal],
      },
      { strategy: { ...mineMetals, build: [{ building: 'storage', level: 2 }] } },
    )
    game.overrides.set(UPGRADE, override)
    await act(context)
    expect(records()).toEqual([['upgrade', outcome, code]])

    game.overrides.clear()
    await act(context)
    expect(game.routes.slice(1)).toEqual([UPGRADE, LAUNCH])
  })

  it('records a read that fails and does nothing in this look', async () => {
    const { game, context, records } = setUp({ asteroids: [metal] }, { strategy: mineMetals })
    game.overrides.set('GET /v1/hubs', { status: 401, error: 'unauthorized' })
    await act(context)
    game.overrides.set('GET /v1/hubs', new Error('500'))
    await act(context)
    expect(game.commands).toEqual([])
    expect(records()).toEqual([
      ['read', 'refused', 'unauthorized'],
      ['read', 'error', 'request_failed'],
    ])
  })

  it('sets a course now and then, and leaves the station alone on the next look', async () => {
    const { game, context, records } = setUp(
      { rigs: 0, inventory: { water: 5_000 } },
      { random: 0 },
    )
    const drift = {
      speed_units_per_hour: 4,
      reach_units: 672,
      consumes: [{ resource_key: 'water', rate_millionths_per_ms: 1 }],
      min_border_distance: 1_000,
      min_hub_distance: 500,
      min_station_distance: 120,
    }
    game.view = { ...game.view, station: { ...game.view.station, drift } }
    await act(context)
    await act(context)
    expect(game.commands.filter(({ route }) => route === COURSE)).toHaveLength(1)
    expect(records()).toContainEqual(['set_course', 'ok', null])
  })
})

describe('help crates', () => {
  const HELP = 'POST /v1/help/requests/:id/send'
  const ASK = 'POST /v1/help/request'
  const waiting = (id: string, x: number, resources: Record<string, number>) => ({
    id,
    x,
    y: 0,
    course: null,
    name: `Pilot ${id}`,
    tier: 1,
    help_request: {
      id: `request-${id}`,
      resources: Object.entries(resources).map(([resource_key, amount]) => ({
        resource_key,
        amount,
      })),
      reputation: 2_000,
      expires_at: '2100-01-01T00:00:00.000Z',
    },
  })

  it('sends the nearest crate that the station can spare whole', async () => {
    const stations = [
      waiting('station', 0, { metals: 10 }),
      waiting('poor', 10, { metals: 10, rig_kits: 1 }),
      waiting('far', 900, { metals: 20 }),
      waiting('near', 400, { metals: 20 }),
      waiting('large', 20, { metals: 501 }),
    ]
    const { game, context, records } = setUp(
      { stations, inventory: { metals: 600 } },
      { random: 0.1 },
    )
    await act(context)
    expect(game.commands.filter(({ route }) => route === HELP)).toEqual([
      { route: HELP, params: { id: 'request-near' }, body: {} },
    ])
    expect(records()).toContainEqual(['send_help', 'ok', null])
  })

  it('keeps its own reserve, its freighters and most chances to itself', async () => {
    const stations = [waiting('near', 400, { water: 20 })]
    const cases = [
      setUp(
        { stations, inventory: { water: 119 } },
        { random: 0.1, profile: { water_reserve_units: 100 } },
      ),
      setUp({ stations, inventory: { water: 600 }, freighters: 0 }, { random: 0.1 }),
      setUp({ stations, inventory: { water: 600 } }, { random: 0.9 }),
    ]
    for (const { game, context } of cases) {
      await act(context)
      expect(game.routes).not.toContain(HELP)
    }
  })

  it('asks for one of the offered crates now and then', async () => {
    const options = ['a', 'b', 'c'].map((id) => ({
      id,
      resources: [{ resource_key: 'metals', amount: 5 }],
      reputation: 1_000,
    }))
    const asking = setUp({}, { random: 0.1 })
    asking.game.helpOptions = options
    await act(asking.context)
    expect(asking.game.commands).toContainEqual({
      route: ASK,
      params: {},
      body: { option_id: 'a' },
    })

    const silent = setUp({}, { random: 0.9 })
    silent.game.helpOptions = options
    await act(silent.context)
    expect(silent.game.routes).not.toContain(ASK)
  })
})
