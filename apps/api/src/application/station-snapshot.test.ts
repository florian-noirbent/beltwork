import {
  buildingLevelEffectKindSchema,
  stationFactorySlowdownReasonSchema,
  stationStatusSchema,
  type ActiveMiningOperation,
} from '@beltwork/contracts'
import {
  BUILDING_LEVEL_EFFECT_KINDS,
  buildingLevelEffects,
  miningRigCapacityForLevel,
  SLOWDOWN_REASONS,
  stationStatus,
  toQuantity,
  type FactoryJob,
  type StationBuildingState,
  type StationState,
} from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameConfig, testRigCargoUnits } from '../test/testGameConfig.js'
import {
  toStationSnapshot,
  type BuildableBuildingDefinition,
  type StationSnapshotContext,
} from './station-snapshot.js'

const rigSlotScaling = testGameConfig.miningDockRig.rigSlotScaling
const { stationRules } = testGameConfig

const station: StationState = {
  id: 'station-1',
  playerId: 'player-1',
  position: { x: 7, y: -3 },
  course: null,
  miningOperations: [],
  lastSimulatedAt: Date.parse('2026-03-11T18:00:00.000Z'),
  buildings: [
    { id: 'b-1', buildingType: 'mining_docks', slotIndex: 2, level: 3, upgrade: null, job: null },
    {
      id: 'b-2',
      buildingType: 'refinery',
      slotIndex: 5,
      level: 1,
      upgrade: {
        startedAt: Date.parse('2026-03-11T17:59:30.000Z'),
        finishAt: Date.parse('2026-03-11T18:00:30.000Z'),
      },
      job: null,
    },
  ],
  // Inserted out of order: the snapshot sorts by key.
  inventory: new Map([
    ['water', toQuantity(40)],
    ['metals', toQuantity(15)],
    ['metal_plates', toQuantity(0)],
    ['Zinc', toQuantity(2)],
  ]),
  tradeTrips: [],
  walletCredits: 0,
  transitCredits: 0,
  vipUntil: null,
  waitingBuilds: [],
  waitingTrips: [],
  incomingCrates: [],
  asteroids: new Map(),
  consumptionRemainders: new Map(),
  conditions: [],
}

const operation: ActiveMiningOperation = {
  id: 'op-1',
  asteroid_id: 'asteroid-1',
  status: 'mining',
  started_at: '2026-03-11T17:50:00.000Z',
  phase_started_at: '2026-03-11T17:50:00.000Z',
  phase_finish_at: '2026-03-11T18:10:00.000Z',
  return_origin_progress: null,
  quantity: 0,
  quantity_target: 300,
  cargo_capacity: 600,
  estimated_asteroid_remaining_units: 900,
  asteroid_remaining_units_at_launch: 1200,
  mining_rate_units_per_min: 65.4,
  travel_ms: 240_000,
}

/** With the construction values of `buildings.json`. */
function buildable(
  id: string,
  name: string,
  construction: Partial<BuildableBuildingDefinition> = {},
): BuildableBuildingDefinition {
  return {
    id,
    name,
    max_level: 10,
    unlock_prereqs: { buildings_required: [] },
    base_build_cost: { metals: 10 },
    base_build_time_sec: 60,
    upgrade_curve: { cost_multiplier_per_level: 1.5, time_multiplier_per_level: 1.5 },
    ...construction,
  }
}

const buildableBuildings: readonly BuildableBuildingDefinition[] = [
  buildable('refinery', 'Refinery'),
  // Storage and the assembler of gameconfig/buildings.json.
  buildable('storage', 'Storage', {
    base_build_cost: { metals: 50, carbon_materials: 25 },
    base_build_time_sec: 120,
  }),
  buildable('mining_docks', 'Mining Docks'),
  buildable('assembler', 'Assembler', {
    unlock_prereqs: { buildings_required: ['refinery:2', 'life_support:2', 'mining_docks:3'] },
    base_build_cost: { metals: 90, conductors: 45, carbon_materials: 30 },
    // A fraction of a second rounds up to a whole second.
    base_build_time_sec: 259.5,
  }),
]

const context: StationSnapshotContext = {
  buildableBuildings,
  buildingDefinitions: new Map(buildableBuildings.map((building) => [building.id, building])),
  miningDockRig: testGameConfig.miningDockRig,
  tradeDock: testGameConfig.tradeDock,
  activeMiningOperations: [operation],
  stationRules,
  // The finish of the refinery's upgrade.
  nextChangeAt: Date.parse('2026-03-11T18:00:30.000Z'),
  parkingDistances: { minBorderDistance: 1_000, minHubDistance: 500, minStationDistance: 120 },
  stationTiers: testGameConfig.catalog.config.buildings.station_tiers,
}

/** Idle and without a job. */
function built(buildingType: string, slotIndex: number, level: number): StationBuildingState {
  return { id: `b-${buildingType}`, buildingType, slotIndex, level, upgrade: null, job: null }
}

describe('toStationSnapshot', () => {
  it('maps the aggregate to the snapshot contract', () => {
    expect(toStationSnapshot(station, context)).toEqual({
      id: 'station-1',
      x: 7,
      y: -3,
      course: null,
      inventory: [
        { resource_key: 'Zinc', amount: 2 },
        { resource_key: 'metal_plates', amount: 0 },
        { resource_key: 'metals', amount: 15 },
        { resource_key: 'water', amount: 40 },
      ],
      buildings: [
        {
          id: 'b-1',
          building_type: 'mining_docks',
          level: 3,
          status: 'idle',
          upgrade_started_at: null,
          upgrade_finish_at: null,
          slot_index: 2,
          factory_job: null,
          // Level 4: 10 * 1.5^3 = 33.75 metals and 60 * 1.5^3 = 202.5 seconds, rounded up.
          next_level: {
            level: 4,
            cost: [{ resource_key: 'metals', amount: 34 }],
            duration_sec: 203,
            unmet_prerequisites: [],
            // The docks give the cargo of their rigs, and the gate caps factories only.
            effects: [
              {
                kind: 'rig_cargo_units',
                current: testRigCargoUnits(3),
                next: testRigCargoUnits(4),
              },
            ],
            life_support_gate: null,
          },
        },
        {
          id: 'b-2',
          building_type: 'refinery',
          level: 1,
          status: 'upgrading',
          upgrade_started_at: '2026-03-11T17:59:30.000Z',
          upgrade_finish_at: '2026-03-11T18:00:30.000Z',
          slot_index: 5,
          factory_job: null,
          // The level its running upgrade reaches. Without life support the gate allows no level.
          next_level: {
            level: 2,
            cost: [{ resource_key: 'metals', amount: 15 }],
            duration_sec: 90,
            unmet_prerequisites: [],
            effects: [],
            life_support_gate: { allowed_level: 0 },
          },
        },
      ],
      mining_rig_capacity: miningRigCapacityForLevel(3, rigSlotScaling),
      // 60 units per minute at docks level 3: 60 * 1.09 ^ 2, to the millionth.
      docks_mining_rate_units_per_min: 71.286,
      mining_rig: {
        cargo_units: testRigCargoUnits(3),
        move_speed_units_per_min: testGameConfig.miningDockRig.moveSpeedUnitsPerMin,
      },
      freighter_capacity: 0,
      drift: null,
      active_mining_operations: [operation],
      buildable_buildings: [
        {
          id: 'storage',
          name: 'Storage',
          cost: [
            { resource_key: 'metals', amount: 50 },
            { resource_key: 'carbon_materials', amount: 25 },
          ],
          duration_sec: 120,
          unmet_prerequisites: [],
        },
        {
          id: 'assembler',
          name: 'Assembler',
          cost: [
            { resource_key: 'metals', amount: 90 },
            { resource_key: 'conductors', amount: 45 },
            { resource_key: 'carbon_materials', amount: 30 },
          ],
          duration_sec: 260,
          // The refinery is being upgraded and keeps its level 1; the docks at level 3 meet theirs.
          unmet_prerequisites: [
            { building_type: 'refinery', level: 2, current_level: 1 },
            { building_type: 'life_support', level: 2, current_level: 0 },
          ],
        },
      ],
      construction_queue: { capacity: 0, jobs: [] },
      mining_queue: { capacity: 0, trips: [] },
      status: expect.any(Object) as unknown,
      next_change_at: '2026-03-11T18:00:30.000Z',
      tier: {
        tier: 1,
        name: 'Outpost',
        total_levels: 4,
        min_total_levels: 0,
        next: { name: 'Settlement', min_total_levels: 12 },
      },
    })
  })

  it('gives a VIP the queues, and the orders that come after them', () => {
    const vip: StationState = {
      ...station,
      vipUntil: station.lastSimulatedAt + 1,
      waitingBuilds: [
        { id: 'job-1', buildingId: 'b-2', buildingType: 'refinery', slotIndex: 5, level: 3 },
        { id: 'job-2', buildingId: 'b-9', buildingType: 'storage', slotIndex: 9, level: 1 },
      ],
      waitingTrips: [{ id: 'trip-1', asteroidId: 'asteroid-1' }],
    }
    const snapshot = toStationSnapshot(vip, context)

    expect(snapshot.construction_queue).toEqual({
      capacity: 2,
      jobs: [
        {
          id: 'job-1',
          position: 1,
          building_id: 'b-2',
          building_type: 'refinery',
          slot_index: 5,
          level: 3,
        },
        {
          id: 'job-2',
          position: 2,
          building_id: 'b-9',
          building_type: 'storage',
          slot_index: 9,
          level: 1,
        },
      ],
    })
    // Docks at level 3 have two rigs.
    expect(snapshot.mining_queue).toEqual({
      capacity: 2,
      trips: [{ id: 'trip-1', position: 1, asteroid_id: 'asteroid-1' }],
    })
    // The refinery runs level 2 and waits for level 3.
    expect(snapshot.buildings.map(({ next_level: next }) => next?.level)).toEqual([4, 4])
    expect(snapshot.buildable_buildings.map(({ id }) => id)).toEqual(['assembler'])
    expect(snapshot.buildable_buildings[0]?.unmet_prerequisites).toEqual([
      { building_type: 'life_support', level: 2, current_level: 0 },
    ])

    const lapsed = toStationSnapshot({ ...vip, vipUntil: station.lastSimulatedAt }, context)
    expect(lapsed.construction_queue).toEqual({ ...snapshot.construction_queue, capacity: 0 })
    expect(lapsed.mining_queue).toEqual({ ...snapshot.mining_queue, capacity: 0 })
  })

  it('sends no next change when the station changes only by a command', () => {
    expect(toStationSnapshot(station, { ...context, nextChangeAt: null }).next_change_at).toBeNull()
  })

  it('sends no next change that a timestamp of the contract cannot name', () => {
    const lastInstant = Date.UTC(9999, 11, 31, 23, 59, 59, 999)
    const nextChangeOf = (nextChangeAt: number) =>
      toStationSnapshot(station, { ...context, nextChangeAt }).next_change_at

    expect(nextChangeOf(lastInstant)).toBe('9999-12-31T23:59:59.999Z')
    // Past the year 9999, then past the range of Date, then past the safe integers of the domain.
    expect(nextChangeOf(lastInstant + 1)).toBeNull()
    expect(nextChangeOf(8.64e15 + 1)).toBeNull()
    expect(nextChangeOf(Number.MAX_SAFE_INTEGER)).toBeNull()
  })

  it('maps every figure of the domain status', () => {
    const status = stationStatus(station, stationRules)
    // No reactor, no radiators, no storage: the station runs at the floor and is over capacity.
    expect(status.slowdownReason).toBe('low_power')
    expect(status.storage.overCapacity).toBe(true)

    expect(toStationSnapshot(station, context).status).toEqual({
      power: {
        generation_w: status.efficiency.power.generationW,
        demand_w: status.efficiency.power.demandW,
        factor_permille: status.efficiency.powerPermille,
      },
      heat: {
        production_mhps: status.efficiency.heat.productionMhps,
        dissipation_mhps: status.efficiency.heat.dissipationMhps,
        factor_permille: status.efficiency.heatPermille,
      },
      storage: {
        used_cm3: status.storage.useCm3,
        capacity_cm3: 0,
        over_capacity: true,
      },
      burned_resources: [],
      life_support_dry: false,
      efficiency_permille: stationRules.efficiencyFloorPermille,
      slowdown_reason: 'low_power',
      allowed_factory_level: 0,
    })
  })

  it('maps a burned resource with its dry instant, and none once it is dry', () => {
    const burning: StationState = {
      ...station,
      buildings: [built('fusion_reactor', 1, 1), built('life_support', 3, 2)],
    }
    const [water] = stationStatus(burning, stationRules).burned
    if (water === undefined || water.dryAt === null) {
      throw new Error('the station burns no water')
    }

    expect(toStationSnapshot(burning, context).status.burned_resources).toEqual([
      {
        resource_key: 'water',
        rate_millionths_per_ms: water.millionthsPerMs,
        dry: false,
        dry_at: new Date(water.dryAt).toISOString(),
      },
    ])
    const dry: StationState = { ...burning, inventory: new Map() }
    expect(toStationSnapshot(dry, context).status).toMatchObject({
      burned_resources: [
        {
          resource_key: 'water',
          rate_millionths_per_ms: water.millionthsPerMs,
          dry: true,
          dry_at: null,
        },
      ],
      life_support_dry: true,
      slowdown_reason: 'no_water',
      allowed_factory_level: 2,
    })
  })

  it('sends no dry instant that a timestamp of the contract cannot name', () => {
    const buildings = [built('fusion_reactor', 1, 1), built('life_support', 3, 2)]
    const dryAtOf = (water: number) => {
      const hoard: StationState = {
        ...station,
        buildings,
        inventory: new Map([['water', toQuantity(water)]]),
      }
      const snapshot = toStationSnapshot(hoard, context)
      expect(stationStatusSchema.safeParse(snapshot.status).success).toBe(true)
      return snapshot.status.burned_resources.map((resource) => [resource.dry, resource.dry_at])
    }
    // At 3 millionths per ms, three units of water last 1 000 000 ms.
    const lastInstant = Date.UTC(9999, 11, 31, 23, 59, 59, 999)
    const lastSpans = Math.floor((lastInstant - station.lastSimulatedAt) / 1_000_000)
    const lastUnits = 3 * lastSpans

    expect(dryAtOf(lastUnits)).toEqual([
      [false, new Date(station.lastSimulatedAt + lastSpans * 1_000_000).toISOString()],
    ])
    // Past the year 9999, then past the range of Date, then past the safe integers of the domain.
    expect(dryAtOf(lastUnits + 3)).toEqual([[false, null]])
    expect(dryAtOf(1_000_000_000_000)).toEqual([[false, null]])
    expect(dryAtOf(Number.MAX_SAFE_INTEGER)).toEqual([[false, null]])
  })

  it('names the reasons and effect kinds of the domain, in the order of the contract', () => {
    expect(stationFactorySlowdownReasonSchema.options).toEqual([...SLOWDOWN_REASONS])
    expect(buildingLevelEffectKindSchema.options).toEqual([...BUILDING_LEVEL_EFFECT_KINDS])
  })

  it('sends the keys in the order the API has always sent them', () => {
    expect(Object.keys(toStationSnapshot(station, context))).toEqual([
      'id',
      'x',
      'y',
      'course',
      'inventory',
      'buildings',
      'mining_rig_capacity',
      'docks_mining_rate_units_per_min',
      'mining_rig',
      'freighter_capacity',
      'drift',
      'active_mining_operations',
      'buildable_buildings',
      'construction_queue',
      'mining_queue',
      'status',
      'next_change_at',
      'tier',
    ])
  })

  it('gives the station the visual tier its built levels reach', () => {
    const tierOf = (levels: readonly number[]) =>
      toStationSnapshot(
        {
          ...station,
          buildings: levels.map((level, index) =>
            built(`building_${String(index)}`, index + 1, level),
          ),
        },
        context,
      ).tier
    expect(tierOf([1, 1, 1, 1])).toEqual({
      tier: 1,
      name: 'Outpost',
      total_levels: 4,
      min_total_levels: 0,
      next: { name: 'Settlement', min_total_levels: 12 },
    })
    expect(tierOf([6, 6])).toEqual({
      tier: 2,
      name: 'Settlement',
      total_levels: 12,
      min_total_levels: 12,
      next: { name: 'Colony', min_total_levels: 30 },
    })
    expect(tierOf([10, 10, 10, 0])).toEqual({
      tier: 3,
      name: 'Colony',
      total_levels: 30,
      min_total_levels: 30,
      next: { name: 'Citadel', min_total_levels: 55 },
    })
    expect(tierOf([10, 10, 10, 10, 10, 5])).toEqual({
      tier: 4,
      name: 'Citadel',
      total_levels: 55,
      min_total_levels: 55,
      next: null,
    })
  })

  it('gives no rig capacity to a station without mining docks', () => {
    const withoutDocks: StationState = {
      ...station,
      buildings: station.buildings.filter((building) => building.buildingType !== 'mining_docks'),
    }

    const snapshot = toStationSnapshot(withoutDocks, context)
    expect(snapshot.mining_rig_capacity).toBe(0)
    expect(snapshot.docks_mining_rate_units_per_min).toBeNull()
    expect(snapshot.mining_rig).toBeNull()
  })

  it('counts the freighters the built Trade Dock can have out', () => {
    const capacityOf = (level: number) =>
      toStationSnapshot({ ...station, buildings: [built('trade_dock', 1, level)] }, context)
        .freighter_capacity

    // Level 0 is under construction.
    expect([0, 1, 4, 5, 9].map(capacityOf)).toEqual([0, 1, 1, 2, 3])
  })

  it('shows docks under construction as constructing at level 0, with no rig capacity', () => {
    const finishAt = Date.parse('2026-03-11T18:05:00.000Z')
    const constructingDocks: StationState = {
      ...station,
      buildings: station.buildings.map((building) =>
        building.buildingType === 'mining_docks'
          ? { ...building, level: 0, upgrade: { startedAt: station.lastSimulatedAt, finishAt } }
          : building,
      ),
    }

    const snapshot = toStationSnapshot(constructingDocks, context)

    expect(snapshot.buildings[0]).toEqual({
      id: 'b-1',
      building_type: 'mining_docks',
      level: 0,
      status: 'constructing',
      upgrade_started_at: '2026-03-11T18:00:00.000Z',
      upgrade_finish_at: '2026-03-11T18:05:00.000Z',
      slot_index: 2,
      factory_job: null,
      next_level: {
        level: 1,
        cost: [{ resource_key: 'metals', amount: 10 }],
        duration_sec: 60,
        unmet_prerequisites: [],
        effects: [{ kind: 'rig_cargo_units', current: 0, next: testRigCargoUnits(1) }],
        life_support_gate: null,
      },
    })
    expect(snapshot.mining_rig_capacity).toBe(0)
    expect(snapshot.docks_mining_rate_units_per_min).toBeNull()
    expect(snapshot.mining_rig).toBeNull()
    expect(snapshot.buildable_buildings.map((building) => building.id)).not.toContain(
      'mining_docks',
    )
  })

  describe('next level', () => {
    /** When it is idle at `level` under these definitions. */
    function nextLevelOfRefinery(
      level: number,
      definitions: StationSnapshotContext['buildingDefinitions'] = context.buildingDefinitions,
    ) {
      const idleRefinery: StationState = {
        ...station,
        buildings: station.buildings.map((building) =>
          building.buildingType === 'refinery' ? { ...building, level, upgrade: null } : building,
        ),
      }
      return toStationSnapshot(idleRefinery, { ...context, buildingDefinitions: definitions })
        .buildings[1]?.next_level
    }

    it('is the level after the current one, up to max_level, and null at it', () => {
      expect(nextLevelOfRefinery(9)?.level).toBe(10)
      expect(nextLevelOfRefinery(10)).toBeNull()
    })

    it('lists the prerequisites the station does not meet for it', () => {
      const definitions = new Map(context.buildingDefinitions).set(
        'refinery',
        buildable('refinery', 'Refinery', {
          unlock_prereqs: { buildings_required: ['mining_docks:3', 'life_support:1'] },
        }),
      )

      expect(nextLevelOfRefinery(1, definitions)?.unmet_prerequisites).toEqual([
        { building_type: 'life_support', level: 1, current_level: 0 },
      ])
    })

    it('is null for a building type that has no definition', () => {
      expect(nextLevelOfRefinery(1, new Map())).toBeNull()
    })

    /** By building type. */
    function nextLevels(buildings: StationBuildingState[]) {
      const snapshot = toStationSnapshot(
        { ...station, buildings },
        { ...context, buildingDefinitions: testGameConfig.catalog.buildingsById },
      )
      return new Map(
        snapshot.buildings.map((building) => [building.building_type, building.next_level]),
      )
    }

    it('names the life support gate of a factory at the level of life support', () => {
      const levels = nextLevels([
        built('life_support', 1, 2),
        built('refinery', 2, 2),
        built('assembler', 3, 1),
      ])
      expect(levels.get('refinery')?.life_support_gate).toEqual({ allowed_level: 2 })
      expect(levels.get('assembler')?.life_support_gate).toBeNull()
      expect(levels.get('life_support')?.life_support_gate).toBeNull()
    })

    it('gives the constraint stats a level changes, as the domain computes them', () => {
      const types = ['fusion_reactor', 'radiators', 'storage', 'life_support', 'refinery']
      const levels = nextLevels(types.map((type, index) => built(type, index + 1, 2)))
      for (const type of types) {
        expect(levels.get(type)?.effects).toEqual(buildingLevelEffects(type, 2, 3, stationRules))
      }
      expect(levels.get('fusion_reactor')?.effects.map((effect) => effect.kind)).toEqual([
        'power_generation_w',
      ])
      expect(levels.get('radiators')?.effects.map((effect) => effect.kind)).toEqual([
        'heat_dissipation_mhps',
      ])
      expect(levels.get('storage')?.effects.map((effect) => effect.kind)).toEqual([
        'storage_capacity_cm3',
      ])
      expect(levels.get('life_support')?.effects).toEqual([
        { kind: 'factory_level_gate', current: 2, next: 3 },
      ])
      expect(levels.get('refinery')?.effects).toEqual([])
    })
  })

  describe('factory jobs', () => {
    const fields = {
      blueprintId: 'refine_metal_plates',
      targetCycles: 4,
      cyclesCompleted: 1,
      outputRemainders: new Map([['metal_plates', 200]]),
    }

    function jobOfRefinery(job: FactoryJob) {
      const withJob: StationState = {
        ...station,
        buildings: station.buildings.map((building) =>
          building.buildingType === 'refinery' ? { ...building, job } : building,
        ),
      }
      return toStationSnapshot(withJob, context).buildings[1]?.factory_job
    }

    it('shows a running job with its cycle', () => {
      const startedAt = Date.parse('2026-03-11T18:00:00.000Z')

      expect(
        jobOfRefinery({
          ...fields,
          status: 'running',
          cycle: { startedAt, durationMs: 47_832, outputPermille: 1040 },
        }),
      ).toEqual({
        blueprint_id: 'refine_metal_plates',
        status: 'running',
        blocked_reason: null,
        target_cycles: 4,
        cycles_completed: 1,
        cycle_started_at: '2026-03-11T18:00:00.000Z',
        cycle_finish_at: '2026-03-11T18:00:47.832Z',
        // The station has no reactor, so its next cycle runs at the floor for lack of power.
        slowdown_reason: 'low_power',
      })
    })

    it('shows a blocked continuous job with its reason and no cycle', () => {
      expect(
        jobOfRefinery({
          ...fields,
          targetCycles: null,
          status: 'blocked',
          blockedReason: 'storage_full',
        }),
      ).toEqual({
        blueprint_id: 'refine_metal_plates',
        status: 'blocked',
        blocked_reason: 'storage_full',
        target_cycles: null,
        cycles_completed: 1,
        cycle_started_at: null,
        cycle_finish_at: null,
        slowdown_reason: 'low_power',
      })
    })

    it('shows a completed job', () => {
      expect(jobOfRefinery({ ...fields, cyclesCompleted: 4, status: 'completed' })).toMatchObject({
        status: 'completed',
        cycles_completed: 4,
        target_cycles: 4,
        // A completed job starts no cycle, so no reason slows it.
        slowdown_reason: null,
      })
    })

    it('refuses a pending job, which a saved station never holds', () => {
      expect(() => jobOfRefinery({ ...fields, status: 'pending' })).toThrow(
        'has not been through the start pass',
      )
    })
  })

  it('maps an empty station', () => {
    const empty: StationState = { ...station, buildings: [], inventory: new Map() }

    const snapshot = toStationSnapshot(empty, { ...context, activeMiningOperations: [] })

    expect(snapshot.inventory).toEqual([])
    expect(snapshot.buildings).toEqual([])
    expect(snapshot.active_mining_operations).toEqual([])
    expect(snapshot.buildable_buildings.map((building) => building.id)).toEqual(
      context.buildableBuildings.map((building) => building.id),
    )
  })
})
