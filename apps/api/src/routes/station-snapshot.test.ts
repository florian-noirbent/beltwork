import { describe, expect, it } from 'vitest'
import { pool } from '../db/client.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { getSessionCookiePair } from '../test/sessionCookie.js'
import { buildTestServer } from '../test/testServer.js'

/**
 * `GET /v1/station` must answer with exactly these bytes for the fixture below. The expected body
 * was recorded from the snapshot code before roadmap item `P1-06` moved it to the station
 * aggregate (`StationState`), its repository and the snapshot mapper, so any change in field
 * order, number format, sort order or derived value shows up here. Roadmap item `P1-09` changed
 * the inventory amounts of the fixture to whole units, since the column holds no other. Roadmap
 * item `P2-03` took the buildable list from the catalog, in config order, and gave each entry the
 * cost, duration and unmet prerequisites of its construction, roadmap item `P3-04` added the
 * `factory_job` of each building, `null` in this fixture, and roadmap item `P2-04` added the
 * `upgrade_started_at` and the `next_level` of each building. Roadmap item `P5-02` added the
 * docks' mining rate of the station and the mining rate of each operation, and roadmap item
 * `P6-07` added the Trade Dock to the buildable list. Roadmap item `P4-06` added the `effects` and
 * the `life_support_gate` of each next level and the station's `status`: the fixture has no
 * reactor, no radiators and no life support, so it runs at the floor for lack of power, and its
 * metals put it over capacity with a use beyond the safe integer range, which the status caps.
 * Roadmap item `P3-08` added the `next_change_at` of the station: the return of the third
 * operation, its first change. Roadmap item `P5-07` added the draw of each rig away to the
 * docks, so the `demand_w` of the three rigs away rose from 29 178 W to 51 356 W. The balancing
 * pass (roadmap item `P7-12`) changed four values of the body: the durations of the three next
 * levels (a time multiplier of 1.7 per level), the radiators among the unmet prerequisites of the
 * refinery, and the cost of the radiators (15 carbon materials instead of 55 metals). The rest of
 * the body is as recorded. The station's visual tier (`tier`, the art plan of December 2026) ends
 * the body: the fixture's few levels keep it at the first tier.
 * `<station-id>` stands for the id of the station that the guest start creates.
 */
const EXPECTED_BODY = [
  '{"id":"<station-id>","x":1200,"y":-340,',
  '"inventory":[{"resource_key":"carbon_materials","amount":0},{"resource_key":"metal_plates","amount":12},',
  '{"resource_key":"metals","amount":9007199254740991},{"resource_key":"water","amount":40}],',
  '"buildings":[',
  '{"id":"00000000-0000-4000-8000-000000000101","building_type":"mining_docks","level":3,"status":"idle","upgrade_started_at":null,"upgrade_finish_at":null,"slot_index":1,"factory_job":null,',
  '"next_level":{"level":4,"cost":[{"resource_key":"metals","amount":349},{"resource_key":"conductors","amount":82},{"resource_key":"carbon_materials","amount":123}],"duration_sec":1081,"unmet_prerequisites":[{"building_type":"scanner_survey","level":1,"current_level":0}],"effects":[{"kind":"rig_cargo_units","current":350,"next":450}],"life_support_gate":null}},',
  '{"id":"00000000-0000-4000-8000-000000000102","building_type":"refinery","level":2,"status":"upgrading","upgrade_started_at":"2026-03-11T18:00:30.000Z","upgrade_finish_at":"2026-03-11T18:01:30.000Z","slot_index":4,"factory_job":null,',
  '"next_level":{"level":3,"cost":[{"resource_key":"metals","amount":175},{"resource_key":"conductors","amount":63},{"resource_key":"carbon_materials","amount":50}],"duration_sec":578,"unmet_prerequisites":[{"building_type":"life_support","level":1,"current_level":0},{"building_type":"radiators","level":1,"current_level":0}],"effects":[],"life_support_gate":{"allowed_level":0}}},',
  '{"id":"00000000-0000-4000-8000-000000000103","building_type":"storage","level":1,"status":"idle","upgrade_started_at":null,"upgrade_finish_at":null,"slot_index":10,"factory_job":null,',
  '"next_level":{"level":2,"cost":[{"resource_key":"metals","amount":78},{"resource_key":"carbon_materials","amount":39}],"duration_sec":204,"unmet_prerequisites":[],"effects":[{"kind":"storage_capacity_cm3","current":60000000,"next":100000000}],"life_support_gate":null}}],',
  '"mining_rig_capacity":2,',
  '"docks_mining_rate_units_per_min":71.286,',
  '"mining_rig":{"cargo_units":350,"move_speed_units_per_min":300},',
  '"active_mining_operations":[',
  '{"id":"00000000-0000-4000-8000-000000000301","asteroid_id":"00000000-0000-4000-8000-000000000201","status":"flying_to_destination","phase_started_at":"2026-03-11T17:50:00.000Z","phase_finish_at":"2026-03-11T18:05:00.000Z","return_origin_progress":null,"quantity":0,"quantity_target":0,"cargo_capacity":600,"estimated_asteroid_remaining_units":777,"asteroid_remaining_units_at_launch":null,"mining_rate_units_per_min":60,"travel_ms":900000},',
  '{"id":"00000000-0000-4000-8000-000000000302","asteroid_id":"00000000-0000-4000-8000-000000000202","status":"mining","phase_started_at":"2026-03-11T17:51:00.000Z","phase_finish_at":"2026-03-11T18:10:00.000Z","return_origin_progress":null,"quantity":0,"quantity_target":500,"cargo_capacity":600,"estimated_asteroid_remaining_units":4000,"asteroid_remaining_units_at_launch":4500,"mining_rate_units_per_min":71.286,"travel_ms":600000},',
  '{"id":"00000000-0000-4000-8000-000000000303","asteroid_id":"00000000-0000-4000-8000-000000000203","status":"returning","phase_started_at":"2026-03-11T17:59:30.000Z","phase_finish_at":"2026-03-11T18:00:30.000Z","return_origin_progress":0.3,"quantity":0,"quantity_target":0,"cargo_capacity":600,"estimated_asteroid_remaining_units":null,"asteroid_remaining_units_at_launch":null,"mining_rate_units_per_min":82.35,"travel_ms":180000}',
  '],',
  '"buildable_buildings":[',
  '{"id":"fusion_reactor","name":"Fusion Reactor","cost":[{"resource_key":"metals","amount":80},{"resource_key":"conductors","amount":30},{"resource_key":"carbon_materials","amount":20}],"duration_sec":180,"unmet_prerequisites":[]},',
  '{"id":"life_support","name":"Life Support","cost":[{"resource_key":"metals","amount":35},{"resource_key":"conductors","amount":20},{"resource_key":"water","amount":80}],"duration_sec":140,"unmet_prerequisites":[]},',
  '{"id":"scanner_survey","name":"Scanner and Survey","cost":[{"resource_key":"metals","amount":30},{"resource_key":"conductors","amount":35}],"duration_sec":110,"unmet_prerequisites":[]},',
  '{"id":"assembler","name":"Assembler","cost":[{"resource_key":"metals","amount":90},{"resource_key":"conductors","amount":45},{"resource_key":"carbon_materials","amount":30}],"duration_sec":260,"unmet_prerequisites":[{"building_type":"life_support","level":2,"current_level":0}]},',
  '{"id":"radiators","name":"Radiators","cost":[{"resource_key":"carbon_materials","amount":15},{"resource_key":"water","amount":40}],"duration_sec":130,"unmet_prerequisites":[]},',
  '{"id":"trade_dock","name":"Trade Dock","cost":[{"resource_key":"metals","amount":70},{"resource_key":"conductors","amount":10},{"resource_key":"carbon_materials","amount":30}],"duration_sec":150,"unmet_prerequisites":[]}',
  '],',
  '"status":{"power":{"generation_w":0,"demand_w":51356,"factor_permille":0},',
  '"heat":{"production_mhps":2899,"dissipation_mhps":0,"factor_permille":0},',
  '"storage":{"used_cm3":9007199254740991,"capacity_cm3":60000000,"over_capacity":true},',
  '"burned_resources":[],"life_support_dry":false,"efficiency_permille":250,"slowdown_reason":"low_power","allowed_factory_level":0},',
  '"next_change_at":"2026-03-11T18:00:30.000Z",',
  '"tier":{"tier":1,"name":"Outpost"}}',
].join('')

/**
 * Replaces the station that a guest start creates with a fixed fixture: position, inventory with
 * the largest safe amount and a zero amount, buildings that are idle and upgrading, and mining
 * operations in each phase, with and without a scan of their asteroid, plus a completed one that
 * the snapshot leaves out. Every active phase ends after the clock time, so the settle of the read
 * changes no operation.
 *
 * @param stationId Station of the guest.
 * @param playerId Owner of the station.
 */
async function seedSnapshotFixture(stationId: string, playerId: string): Promise<void> {
  await pool.query('update stations set x = 1200, y = -340 where id = $1', [stationId])
  await pool.query('delete from station_inventory where station_id = $1', [stationId])
  await pool.query(
    `insert into station_inventory (station_id, resource_key, amount) values
       ($1, 'water', '40'), ($1, 'metals', '9007199254740991'),
       ($1, 'metal_plates', '12'), ($1, 'carbon_materials', '0')`,
    [stationId],
  )
  await pool.query(
    `insert into station_buildings (id, station_id, slot_index, building_type, level, status, upgrade_started_at, finish_at) values
       ('00000000-0000-4000-8000-000000000103', $1, 10, 'storage', 1, 'idle', null, null),
       ('00000000-0000-4000-8000-000000000102', $1, 4, 'refinery', 2, 'upgrading', '2026-03-11T18:00:30.000Z', '2026-03-11T18:01:30.000Z'),
       ('00000000-0000-4000-8000-000000000101', $1, 1, 'mining_docks', 3, 'idle', null, null)`,
    [stationId],
  )
  await pool.query(
    `insert into asteroid (id, template_id, x, y, remaining_units, seed) values
       ('00000000-0000-4000-8000-000000000201', 'common_chondrite', 1500, -340, 800, 'a'),
       ('00000000-0000-4000-8000-000000000202', 'common_chondrite', 1200, 0, 4000, 'b'),
       ('00000000-0000-4000-8000-000000000203', 'common_chondrite', 2000, 260, 900, 'c')`,
  )
  await pool.query(
    `insert into scanned_asteroids (player_id, asteroid_id, remaining_units) values
       ($1, '00000000-0000-4000-8000-000000000201', 777)`,
    [playerId],
  )
  await pool.query(
    `insert into mining_operations
       (id, station_id, asteroid_id, status, started_at, phase_started_at, phase_finish_at,
        completed_at, cargo_capacity, mining_rate_units_per_min, travel_ms, quantity,
        quantity_target, estimated_asteroid_remaining_units, asteroid_remaining_units_at_launch)
     values
       ('00000000-0000-4000-8000-000000000303', $1, '00000000-0000-4000-8000-000000000203',
        'returning', '2026-03-11T17:52:00.000Z', '2026-03-11T17:59:30.000Z',
        '2026-03-11T18:00:30.000Z', null, 600, 82.35, 180000, 0, 0, null, null),
       ('00000000-0000-4000-8000-000000000302', $1, '00000000-0000-4000-8000-000000000202',
        'mining', '2026-03-11T17:41:00.000Z', '2026-03-11T17:51:00.000Z',
        '2026-03-11T18:10:00.000Z', null, 600, 71.286, 600000, 0, 500, 4000, 4500),
       ('00000000-0000-4000-8000-000000000301', $1, '00000000-0000-4000-8000-000000000201',
        'flying_to_destination', '2026-03-11T17:40:00.000Z', '2026-03-11T17:50:00.000Z',
        '2026-03-11T18:05:00.000Z', null, 600, 60, 900000, 0, 0, 900, null),
       ('00000000-0000-4000-8000-000000000304', $1, '00000000-0000-4000-8000-000000000203',
        'returning', '2026-03-11T17:00:00.000Z', '2026-03-11T17:10:00.000Z',
        '2026-03-11T17:20:00.000Z', '2026-03-11T17:20:00.000Z', 600, 60, 600000, 100, 100, null, null)`,
    [stationId],
  )
}

describe('GET /v1/station output', () => {
  it.runIf(process.env.RUN_DB_TESTS === '1')(
    'returns the recorded bytes for a fixed station',
    async () => {
      await clearTestDatabase()
      const app = buildTestServer({ checkReadiness: async () => {} })

      const startNowResponse = await app.inject({ method: 'POST', url: '/v1/session/start-now' })
      const cookie = getSessionCookiePair(startNowResponse.headers['set-cookie'])
      const stationResult = await pool.query<{ id: string; player_id: string }>(
        'select id, player_id from stations',
      )
      const [station] = stationResult.rows
      if (!station) {
        throw new Error('the guest start created no station')
      }
      await seedSnapshotFixture(station.id, station.player_id)

      const response = await app.inject({
        method: 'GET',
        url: '/v1/station',
        headers: { cookie },
      })

      expect(response.statusCode).toBe(200)
      expect(response.body).toBe(EXPECTED_BODY.replace('<station-id>', station.id))
      await app.close()
    },
  )
})
