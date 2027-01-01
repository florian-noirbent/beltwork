import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it, vi } from 'vitest'
import { ApiContractError } from '../../api/errors'
import {
  buildActiveMiningOperation,
  buildBuildableBuilding,
  buildBuildingNextLevel,
  buildFactoryJob,
  buildInventoryItem,
  buildMapHub,
  buildMapSnapshotResponse,
  buildMapStation,
  buildScannedAsteroid,
  buildStationBuilding,
  buildStationSnapshotResponse,
  buildUnscannedAsteroid,
  captureContractErrorLog,
  fixtureId,
  routeResponse,
  unvalidatedJsonResponse,
} from '../../test/fixtures/apiResponses'
import {
  cancelStationConstruction,
  cancelWaitingBuild,
  cancelWaitingTrip,
  createStationBuilding,
  discardGoods,
  moveStationBuilding,
  fetchMapShips,
  fetchMapSnapshot,
  fetchStationSnapshot,
  recallMiningOperation,
  scanAsteroid,
  startMiningOperation,
  startProduction,
  stopProduction,
  upgradeStationBuilding,
} from './api'

describe('station api', () => {
  it('maps the station snapshot body to the station view model', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(
        apiRoutes.station.getStation,
        200,
        buildStationSnapshotResponse({
          course: {
            to_x: 440,
            to_y: -25,
            speed_units_per_hour: 4,
            started_at: new Date(1_800_000_000_000).toISOString(),
          },
          drift: {
            speed_units_per_hour: 6,
            reach_units: 1_008,
            consumes: [{ resource_key: 'water', rate_millionths_per_ms: 2 }],
            min_border_distance: 1_000,
            min_hub_distance: 500,
            min_station_distance: 120,
          },
          inventory: [buildInventoryItem({ resource_key: 'metals', amount: 12 })],
          buildings: [
            buildStationBuilding({
              status: 'upgrading',
              upgrade_started_at: '2026-03-12T17:57:12.000Z',
              upgrade_finish_at: '2026-03-12T18:00:00.000Z',
              slot_index: 4,
              next_level: buildBuildingNextLevel({
                effects: [{ kind: 'power_generation_w', current: 120_000, next: 153_600 }],
              }),
            }),
            buildStationBuilding({
              id: fixtureId(202),
              building_type: 'refinery',
              slot_index: 5,
              factory_job: buildFactoryJob({
                status: 'blocked',
                blocked_reason: 'missing_inputs',
                target_cycles: 10,
                cycles_completed: 3,
                cycle_started_at: null,
                cycle_finish_at: null,
              }),
              next_level: buildBuildingNextLevel({ life_support_gate: { allowed_level: 1 } }),
            }),
          ],
          buildable_buildings: [
            buildBuildableBuilding({
              id: 'refinery',
              name: 'Refinery',
              cost: [
                { resource_key: 'metals', amount: 70 },
                { resource_key: 'conductors', amount: 25 },
              ],
              duration_sec: 240,
              unmet_prerequisites: [{ building_type: 'life_support', level: 1, current_level: 0 }],
            }),
          ],
          mining_rig_capacity: 2,
          docks_mining_rate_units_per_min: 65.4,
          mining_rig: { cargo_units: 500, move_speed_units_per_min: 250 },
          freighter_capacity: 2,
          active_mining_operations: [
            buildActiveMiningOperation({
              status: 'returning',
              return_origin_progress: 0.25,
              mining_rate_units_per_min: 75.21,
              travel_ms: 240_000,
            }),
          ],
          construction_queue: {
            capacity: 2,
            jobs: [
              {
                id: fixtureId(501),
                position: 1,
                building_id: fixtureId(202),
                building_type: 'refinery',
                slot_index: 5,
                level: 2,
              },
            ],
          },
          mining_queue: {
            capacity: 2,
            trips: [{ id: fixtureId(502), position: 1, asteroid_id: fixtureId(401) }],
          },
          next_change_at: '2026-03-12T17:05:00.000Z',
          tier: {
            tier: 2,
            name: 'Settlement',
            total_levels: 14,
            min_total_levels: 12,
            next: { name: 'Colony', min_total_levels: 30 },
          },
        }),
      ),
    )

    await expect(fetchStationSnapshot()).resolves.toEqual({
      id: fixtureId(101),
      x: 140,
      y: -25,
      course: { to: { x: 440, y: -25 }, speedUnitsPerHour: 4, startedAt: 1_800_000_000_000 },
      inventory: [{ resourceKey: 'metals', amount: 12 }],
      buildings: [
        {
          id: fixtureId(201),
          type: 'fusion_reactor',
          level: 1,
          status: 'upgrading',
          upgradeStartedAt: '2026-03-12T17:57:12.000Z',
          upgradeFinishAt: '2026-03-12T18:00:00.000Z',
          slotIndex: 4,
          factoryJob: null,
          nextLevel: {
            level: 2,
            cost: [{ resourceKey: 'metals', amount: 128 }],
            durationSec: 261,
            unmetPrerequisites: [],
            effects: [{ kind: 'power_generation_w', current: 120_000, next: 153_600 }],
            lifeSupportGateLevel: null,
          },
        },
        {
          id: fixtureId(202),
          type: 'refinery',
          level: 1,
          status: 'idle',
          upgradeStartedAt: null,
          upgradeFinishAt: null,
          slotIndex: 5,
          factoryJob: {
            blueprintId: 'refine_metal_plates',
            status: 'blocked',
            blockedReason: 'missing_inputs',
            targetCycles: 10,
            cyclesCompleted: 3,
            cycleStartedAt: null,
            cycleFinishAt: null,
            slowdownReason: null,
          },
          nextLevel: {
            level: 2,
            cost: [{ resourceKey: 'metals', amount: 128 }],
            durationSec: 261,
            unmetPrerequisites: [],
            effects: [],
            lifeSupportGateLevel: 1,
          },
        },
      ],
      buildableBuildings: [
        {
          id: 'refinery',
          name: 'Refinery',
          cost: [
            { resourceKey: 'metals', amount: 70 },
            { resourceKey: 'conductors', amount: 25 },
          ],
          durationSec: 240,
          unmetPrerequisites: [{ buildingType: 'life_support', level: 1, currentLevel: 0 }],
        },
      ],
      miningRigCapacity: 2,
      docksMiningRateUnitsPerMin: 65.4,
      miningRig: { cargoUnits: 500, moveSpeedUnitsPerMin: 250 },
      freighterCapacity: 2,
      drift: {
        speedUnitsPerHour: 6,
        reachUnits: 1_008,
        consumes: [{ resourceKey: 'water', rateMillionthsPerMs: 2 }],
        parking: { minBorderDistance: 1_000, minHubDistance: 500, minStationDistance: 120 },
      },
      constructionQueue: {
        capacity: 2,
        jobs: [
          {
            id: fixtureId(501),
            position: 1,
            buildingId: fixtureId(202),
            buildingType: 'refinery',
            slotIndex: 5,
            level: 2,
          },
        ],
      },
      miningQueue: {
        capacity: 2,
        trips: [{ id: fixtureId(502), position: 1, asteroidId: fixtureId(401) }],
      },
      activeMiningOperations: [
        {
          id: fixtureId(301),
          asteroidId: fixtureId(401),
          status: 'returning',
          startedAt: '2026-03-12T17:00:00.000Z',
          phaseStartedAt: '2026-03-12T17:00:00.000Z',
          phaseFinishAt: '2026-03-12T17:05:00.000Z',
          returnOriginProgress: 0.25,
          quantity: 0,
          quantityTarget: 100,
          cargoCapacity: 100,
          estimatedAsteroidRemainingUnits: null,
          asteroidRemainingUnitsAtLaunch: null,
          miningRateUnitsPerMin: 75.21,
          travelMs: 240_000,
        },
      ],
      status: {
        power: { generationW: 120_000, demandW: 35_000, factorPermille: 1000 },
        heat: { productionMhps: 2_700, dissipationMhps: 3_600, factorPermille: 1000 },
        storage: { usedCm3: 15_000_000, capacityCm3: 60_000_000, overCapacity: false },
        burnedResources: [
          {
            resourceKey: 'water',
            rateMillionthsPerMs: 80,
            dry: false,
            dryAt: '2026-03-12T17:20:50.000Z',
          },
        ],
        lifeSupportDry: false,
        efficiencyPermille: 1000,
        slowdownReason: null,
        allowedFactoryLevel: 2,
      },
      nextChangeAt: '2026-03-12T17:05:00.000Z',
      tier: {
        tier: 2,
        name: 'Settlement',
        totalLevels: 14,
        minTotalLevels: 12,
        next: { name: 'Colony', minTotalLevels: 30 },
      },
    })
  })

  it("maps the stations, the hubs, the scanned and unscanned asteroids and the week's cycler of the map body", async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(
        apiRoutes.map.getMap,
        200,
        buildMapSnapshotResponse({
          stations: [buildMapStation()],
          hubs: [
            buildMapHub(),
            buildMapHub({
              id: 'tranquility_relay',
              name: 'Tranquility Relay',
              operator: 'moon',
              x: 1600,
              y: 8200,
            }),
          ],
          asteroids: [buildUnscannedAsteroid({ id: fixtureId(402) }), buildScannedAsteroid()],
          cycler: {
            week_id: fixtureId(900),
            opens_at: '2027-01-04T00:00:00.000Z',
            closes_at: '2027-01-11T00:00:00.000Z',
            path: { entry: { x: 0, y: 3000.5 }, exit: { x: 10_000, y: 6000 } },
          },
        }),
      ),
    )

    await expect(fetchMapSnapshot()).resolves.toEqual({
      worldBounds: { minX: 0, maxX: 10000, minY: 0, maxY: 10000 },
      stations: [
        {
          id: fixtureId(101),
          name: 'Calm Prospector 0421',
          x: 140,
          y: -25,
          course: null,
          tier: 1,
          helpRequest: null,
        },
      ],
      hubs: [
        { id: 'ares_depot', name: 'Ares Freight Depot', operator: 'mars', x: 1500, y: 0 },
        { id: 'tranquility_relay', name: 'Tranquility Relay', operator: 'moon', x: 1600, y: 8200 },
      ],
      asteroids: [
        {
          id: fixtureId(402),
          x: 300,
          y: 200,
          isScanned: false,
          positionedAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
          drift: { x: 0, y: 0 },
        },
        {
          id: fixtureId(401),
          x: 300,
          y: 200,
          isScanned: true,
          drift: { x: 0, y: 0 },
          positionedAtMs: Date.parse('2026-01-01T00:00:00.000Z'),
          name: 'Carbonaceous Chunk',
          yieldMultiplier: 1,
          composition: { water: 0.5, carbon_materials: 0.5 },
          templateId: 'carbonaceous_chunk',
          scannedRemainingUnits: 1200,
          scannedAt: '2026-03-12T17:00:00.000Z',
        },
      ],
      scanArea: { x: 140, y: -25, rangeUnits: 1200 },
      cycler: {
        id: fixtureId(900),
        opensAtMs: Date.parse('2027-01-04T00:00:00.000Z'),
        closesAtMs: Date.parse('2027-01-11T00:00:00.000Z'),
        path: { entry: { x: 0, y: 3000.5 }, exit: { x: 10_000, y: 6000 } },
      },
    })
  })

  it('maps a map body without a scan area', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(
      routeResponse(apiRoutes.map.getMap, 200, buildMapSnapshotResponse({ scan_area: null })),
    )

    await expect(fetchMapSnapshot()).resolves.toMatchObject({ scanArea: null })
  })

  it('loads the whole map without a bounding box, and an area with one', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockImplementation(async () =>
        routeResponse(apiRoutes.map.getMap, 200, buildMapSnapshotResponse()),
      )

    await fetchMapSnapshot()
    await fetchMapSnapshot({ minX: -100, maxX: 2500, minY: 0, maxY: 750 })

    expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual([
      'http://localhost:3000/v1/map',
      `http://localhost:3000/v1/map?bbox=${encodeURIComponent('-100,0,2500,750')}`,
    ])
  })

  it('sends each station command as its route contract describes', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockImplementation(async () =>
        routeResponse(apiRoutes.station.getStation, 200, buildStationSnapshotResponse()),
      )

    await createStationBuilding('life_support', 3, true)
    await upgradeStationBuilding(fixtureId(201), false)
    await cancelStationConstruction(fixtureId(201))
    await moveStationBuilding(fixtureId(201), 7)
    await cancelWaitingBuild(fixtureId(501))
    await discardGoods('metals', 40)
    await startMiningOperation(fixtureId(401), true)
    await cancelWaitingTrip(fixtureId(502))
    await recallMiningOperation(fixtureId(301))
    await startProduction(fixtureId(202), {
      blueprintId: 'refine_metal_plates',
      mode: 'continuous',
    })
    await startProduction(fixtureId(202), {
      blueprintId: 'refine_metal_plates',
      mode: 'batch',
      batchCount: 12,
    })
    await stopProduction(fixtureId(202))

    expect(
      fetchSpy.mock.calls.map(([url, init]) => [init?.method, String(url), init?.body]),
    ).toEqual([
      [
        'POST',
        'http://localhost:3000/v1/station/buildings',
        '{"building_type":"life_support","slot_index":3,"queue":true}',
      ],
      [
        'PATCH',
        `http://localhost:3000/v1/station/buildings/${fixtureId(201)}`,
        '{"action":"upgrade","queue":false}',
      ],
      [
        'PATCH',
        `http://localhost:3000/v1/station/buildings/${fixtureId(201)}`,
        '{"action":"cancel"}',
      ],
      [
        'PATCH',
        `http://localhost:3000/v1/station/buildings/${fixtureId(201)}`,
        '{"action":"move","slot_index":7}',
      ],
      [
        'DELETE',
        `http://localhost:3000/v1/station/construction-queue/${fixtureId(501)}`,
        undefined,
      ],
      [
        'POST',
        'http://localhost:3000/v1/station/inventory/discard',
        '{"resource_key":"metals","amount":40}',
      ],
      [
        'POST',
        'http://localhost:3000/v1/mining/operations',
        `{"asteroid_id":"${fixtureId(401)}","queue":true}`,
      ],
      ['DELETE', `http://localhost:3000/v1/mining/queue/${fixtureId(502)}`, undefined],
      [
        'PATCH',
        `http://localhost:3000/v1/mining/operations/${fixtureId(301)}`,
        '{"action":"recall"}',
      ],
      [
        'PUT',
        `http://localhost:3000/v1/station/buildings/${fixtureId(202)}/production`,
        '{"blueprint_id":"refine_metal_plates","mode":"continuous"}',
      ],
      [
        'PUT',
        `http://localhost:3000/v1/station/buildings/${fixtureId(202)}/production`,
        '{"blueprint_id":"refine_metal_plates","mode":"batch","batch_count":12}',
      ],
      [
        'DELETE',
        `http://localhost:3000/v1/station/buildings/${fixtureId(202)}/production`,
        undefined,
      ],
    ])
  })

  it('checks the scan response against its contract', async () => {
    captureContractErrorLog()
    vi.spyOn(window, 'fetch').mockResolvedValue(
      unvalidatedJsonResponse(200, { scanned: true, asteroid_id: fixtureId(401) }),
    )

    await expect(scanAsteroid(fixtureId(401))).rejects.toBeInstanceOf(ApiContractError)
  })

  it('rejects a station body that breaks the contract instead of mapping it', async () => {
    captureContractErrorLog()
    // JSON leaves out an undefined property, so the body has no `mining_rig_capacity`.
    vi.spyOn(window, 'fetch').mockResolvedValue(
      unvalidatedJsonResponse(200, {
        ...buildStationSnapshotResponse(),
        mining_rig_capacity: undefined,
      }),
    )

    await expect(fetchStationSnapshot()).rejects.toBeInstanceOf(ApiContractError)
  })
})

describe('fetchMapShips', () => {
  const shipResponse = (id: number, homeAtMs: number) => ({
    id: fixtureId(id),
    station_id: fixtureId(100),
    destination: { kind: 'hub' as const, hub_id: 'ares_depot' },
    launched_at: new Date(0).toISOString(),
    home_at: new Date(homeAtMs).toISOString(),
    outbound_ms: 10_000,
    return_ms: 10_000,
  })

  const place = (id: number, x: number) => ({
    id: fixtureId(id),
    x,
    y: 0,
    course: null,
    help_request: null,
  })

  function answer(
    isFull: boolean,
    cursor: string,
    ships: ReturnType<typeof shipResponse>[],
    stations: ReturnType<typeof place>[] = [],
  ) {
    return vi
      .spyOn(window, 'fetch')
      .mockResolvedValueOnce(
        routeResponse(apiRoutes.map.getMapShips, 200, { is_full: isFull, cursor, ships, stations }),
      )
  }
  const homeTimes = (ships: { id: string; homeAtMs: number }[]) =>
    ships.map(({ id, homeAtMs }) => [id, homeAtMs])

  it('merges what changed into the ships it had, and drops those that are home', async () => {
    const first = answer(
      true,
      '7-1000',
      [1, 2, 3].map((id) => shipResponse(id, id * 100_000)),
    )
    const loaded = await fetchMapShips(null, 1_000)
    expect(String(first.mock.lastCall?.[0])).not.toContain('since')

    // Since then 1 came home, 2 was recalled, 3 was recalled and is home, and 4 left.
    const next = answer(false, '9-120000', [
      shipResponse(2, 130_000),
      shipResponse(3, 110_000),
      shipResponse(4, 400_000),
    ])
    const merged = await fetchMapShips(loaded, 120_000)

    expect(String(next.mock.lastCall?.[0])).toContain('since=7-1000')
    expect(merged.cursor).toBe('9-120000')
    expect(homeTimes(merged.ships)).toEqual([
      [fixtureId(2), 130_000],
      [fixtureId(4), 400_000],
    ])
  })

  it('keeps where every station is, as of the last answer about it', async () => {
    answer(true, '7-1000', [], [place(1, 100), place(2, 200)])
    const loaded = await fetchMapShips(null, 1_000)
    answer(false, '9-2000', [], [place(2, 250)])

    expect((await fetchMapShips(loaded, 2_000)).stationPlaces).toEqual([
      { id: fixtureId(1), x: 100, y: 0, course: null, helpRequest: null },
      { id: fixtureId(2), x: 250, y: 0, course: null, helpRequest: null },
    ])
  })

  it('starts over when the API answers with every ship', async () => {
    answer(true, '7-1000', [shipResponse(1, 100_000)])
    const loaded = await fetchMapShips(null, 1_000)
    answer(true, '9-2000', [shipResponse(2, 200_000)])

    expect(homeTimes((await fetchMapShips(loaded, 2_000)).ships)).toEqual([[fixtureId(2), 200_000]])
  })
})
