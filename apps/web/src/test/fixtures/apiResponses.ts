import {
  activeMiningOperationSchema,
  authenticatedSessionResponseSchema,
  authProfileSchema,
  buildableBuildingSchema,
  buildingNextLevelSchema,
  catalogResponseSchema,
  journalEventSchema,
  journalEventsResponseSchema,
  mapHubSchema,
  mapSnapshotResponseSchema,
  mapStationSchema,
  requestErrorResponses,
  scannedMapAsteroidSchema,
  stationBuildingSchema,
  stationFactoryJobSchema,
  stationInventoryItemSchema,
  stationSnapshotResponseSchema,
  stationStatusSchema,
  unscannedMapAsteroidSchema,
  apiRoutes,
  type AuthProfile,
  type JournalEventsResponse,
  type RouteContract,
} from '@beltwork/contracts'
import { vi } from 'vitest'
import type { z } from 'zod'

/**
 * API response fixtures for web tests, built from the schemas of `@beltwork/contracts`.
 *
 * Every builder fills a valid body with defaults, applies the test's overrides and parses the
 * result with the contract schema, so a fixture that the API could not send fails the test that
 * builds it. `routeResponse` wraps a body in the `Response` a route sends, again checked against
 * that route's schema for the status, and `requestErrorResponse` does the same for the errors any
 * request can get. `unvalidatedJsonResponse` skips the check: only tests of how the client
 * rejects a body that breaks the contract use it, together with `captureContractErrorLog`.
 */

/**
 * Builds a stable entity id for fixtures, since response ids must be UUID-shaped.
 *
 * @param index A small number that tells the fixtures of one test apart.
 * @returns `00000000-0000-4000-8000-` followed by `index` in 12 hexadecimal digits.
 */
export function fixtureId(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`
}

/**
 * Makes a fixture builder for one schema.
 *
 * @param schema The contract schema of the body.
 * @param defaults A complete, valid body.
 * @returns A builder that merges overrides over the defaults and parses the result.
 */
export function fixtureBuilder<Schema extends z.ZodType<object, object>>(
  schema: Schema,
  defaults: NoInfer<z.input<Schema>>,
): (overrides?: Partial<z.input<Schema>>) => z.output<Schema> {
  return (overrides = {}) => schema.parse({ ...defaults, ...overrides })
}

/** A guest profile. */
export const buildAuthProfile = fixtureBuilder(authProfileSchema, {
  id: fixtureId(1),
  display_name: 'Calm Prospector 0421',
  auth_type: 'guest',
  email: '',
  google_linked: false,
  google_linked_email: '',
  portrait: 1,
})

/**
 * Builds the body of a successful sign-in, registration, link or settings request.
 *
 * @param profile Overrides of the default guest profile.
 * @returns `{ authenticated: true, profile }`, parsed with its schema.
 */
export function buildAuthenticatedSession(profile: Partial<AuthProfile> = {}) {
  return authenticatedSessionResponseSchema.parse({
    authenticated: true,
    profile: buildAuthProfile(profile),
  })
}

/** One inventory line. */
export const buildInventoryItem = fixtureBuilder(stationInventoryItemSchema, {
  resource_key: 'water',
  amount: 100,
})

/** An idle level 1 building in slot 1. */
export const buildStationBuilding = fixtureBuilder(stationBuildingSchema, {
  id: fixtureId(201),
  building_type: 'fusion_reactor',
  level: 1,
  status: 'idle',
  upgrade_started_at: null,
  upgrade_finish_at: null,
  slot_index: 1,
  factory_job: null,
  next_level: null,
})

/** A continuous Metal Plating job running its first cycle, at full speed. */
export const buildFactoryJob = fixtureBuilder(stationFactoryJobSchema, {
  blueprint_id: 'refine_metal_plates',
  status: 'running',
  blocked_reason: null,
  target_cycles: null,
  cycles_completed: 0,
  cycle_started_at: '2026-03-12T17:00:00.000Z',
  cycle_finish_at: '2026-03-12T17:01:00.000Z',
  slowdown_reason: null,
})

/**
 * The next level of a placed building: level 2, costing 128 metals and 261 seconds, with no unmet
 * prerequisite, no constraint effect and no life support gate.
 */
export const buildBuildingNextLevel = fixtureBuilder(buildingNextLevelSchema, {
  level: 2,
  cost: [{ resource_key: 'metals', amount: 128 }],
  duration_sec: 261,
  unmet_prerequisites: [],
  effects: [],
  life_support_gate: null,
})

/**
 * The status of a station at full speed: a reactor that covers its demand, radiators that cover
 * its heat, storage a quarter full, water burning, and life support that allows factory level 2.
 */
export const buildStationStatus = fixtureBuilder(stationStatusSchema, {
  power: { generation_w: 120_000, demand_w: 35_000, factor_permille: 1000 },
  heat: { production_mhps: 2_700, dissipation_mhps: 3_600, factor_permille: 1000 },
  storage: { used_cm3: 15_000_000, capacity_cm3: 60_000_000, over_capacity: false },
  burned_resources: [
    {
      resource_key: 'water',
      rate_millionths_per_ms: 80,
      dry: false,
      dry_at: '2026-03-12T17:20:50.000Z',
    },
  ],
  life_support_dry: false,
  efficiency_permille: 1000,
  slowdown_reason: null,
  allowed_factory_level: 2,
})

/** A building the station can build at once: no unmet prerequisite. */
export const buildBuildableBuilding = fixtureBuilder(buildableBuildingSchema, {
  id: 'fusion_reactor',
  name: 'Fusion Reactor',
  cost: [{ resource_key: 'metals', amount: 80 }],
  duration_sec: 180,
  unmet_prerequisites: [],
})

/** A rig flying to its asteroid. */
export const buildActiveMiningOperation = fixtureBuilder(activeMiningOperationSchema, {
  id: fixtureId(301),
  asteroid_id: fixtureId(401),
  status: 'flying_to_destination',
  phase_started_at: '2026-03-12T17:00:00.000Z',
  phase_finish_at: '2026-03-12T17:05:00.000Z',
  return_origin_progress: null,
  quantity: 0,
  quantity_target: 100,
  cargo_capacity: 100,
  estimated_asteroid_remaining_units: null,
  asteroid_remaining_units_at_launch: null,
  mining_rate_units_per_min: 60,
  travel_ms: 300_000,
})

/** A station with no building, one rig, no operation and the status of `buildStationStatus`. */
export const buildStationSnapshotResponse = fixtureBuilder(stationSnapshotResponseSchema, {
  id: fixtureId(101),
  x: 140,
  y: -25,
  inventory: [],
  buildings: [],
  buildable_buildings: [],
  mining_rig_capacity: 1,
  docks_mining_rate_units_per_min: 60,
  mining_rig: { cargo_units: 600, move_speed_units_per_min: 300 },
  active_mining_operations: [],
  status: buildStationStatus(),
  next_change_at: null,
  tier: { tier: 1, name: 'Outpost' },
})

/** A station on the map. */
export const buildMapStation = fixtureBuilder(mapStationSchema, {
  id: fixtureId(101),
  x: 140,
  y: -25,
  name: 'Calm Prospector 0421',
  tier: 1,
})

/** An asteroid the player has not scanned. */
export const buildUnscannedAsteroid = fixtureBuilder(unscannedMapAsteroidSchema, {
  id: fixtureId(401),
  x: 300,
  y: 200,
  is_scanned: false,
  in_scan_range: true,
})

/** An asteroid the player has scanned. */
export const buildScannedAsteroid = fixtureBuilder(scannedMapAsteroidSchema, {
  id: fixtureId(401),
  x: 300,
  y: 200,
  is_scanned: true,
  in_scan_range: true,
  name: 'Carbonaceous Chunk',
  yield_multiplier: 1,
  composition: { water: 0.5, carbon_materials: 0.5 },
  template_id: 'carbonaceous_chunk',
  scanned_remaining_units: 1200,
  scanned_at: '2026-03-12T17:00:00.000Z',
})

/** A hub on the map. */
export const buildMapHub = fixtureBuilder(mapHubSchema, {
  id: 'ares_depot',
  name: 'Ares Freight Depot',
  operator: 'mars',
  x: 1500,
  y: 0,
})

/** A map with the default bounds and no station, hub or asteroid. */
export const buildMapSnapshotResponse = fixtureBuilder(mapSnapshotResponseSchema, {
  world_bounds: { min_x: 0, max_x: 10000, min_y: 0, max_y: 10000 },
  stations: [],
  hubs: [],
  asteroids: [],
  scan_area: { x: 140, y: -25, range_units: 1200 },
  cycler: null,
})

/**
 * A small game catalog: four raw resources and two components, six building types and two
 * refinery blueprints, the second from refinery level 2. Some names differ on purpose from the id
 * written in title case (`water` is "Water Ice", `scanner_survey` is "Survey Array"), so a test
 * can tell a catalog name from a formatted id. `max_batch_cycles` is 50, not the 1000 of the game
 * config, so a test can tell the catalog's bound from a hard-coded one, and
 * `default_price_tolerance_permille` is 20, not the 10 of the game config, for the same reason.
 */
export const buildCatalogResponse = fixtureBuilder(catalogResponseSchema, {
  resources: [
    { id: 'water', name: 'Water Ice', icon: 'res_water', tags: ['raw'] },
    { id: 'metals', name: 'Metals', icon: 'res_metals', tags: ['raw'] },
    { id: 'conductors', name: 'Conductors', icon: 'res_conductors', tags: ['raw'] },
    { id: 'carbon_materials', name: 'Carbon Materials', icon: 'res_carbon', tags: ['raw'] },
    { id: 'metal_plates', name: 'Metal Plates', icon: 'cmp_metal_plates', tags: ['component'] },
    { id: 'coolant_cells', name: 'Coolant Cells', icon: 'cmp_coolant_cells', tags: ['component'] },
  ],
  buildings: [
    {
      id: 'fusion_reactor',
      name: 'Fusion Reactor',
      icon: 'bld_fusion_reactor',
      description: 'Generates power.',
      max_level: 10,
      enabled: true,
    },
    {
      id: 'life_support',
      name: 'Life Support',
      icon: 'bld_life_support',
      description: 'Keeps the crew alive.',
      max_level: 10,
      enabled: true,
    },
    {
      id: 'storage',
      name: 'Storage',
      icon: 'bld_storage',
      description: 'Holds resources.',
      max_level: 10,
      enabled: true,
    },
    {
      id: 'scanner_survey',
      name: 'Survey Array',
      icon: 'bld_scanner_survey',
      description: 'Scans asteroids.',
      max_level: 10,
      enabled: true,
    },
    {
      id: 'refinery',
      name: 'Refinery',
      icon: 'bld_refinery',
      description: 'Turns raw resources into components.',
      max_level: 10,
      enabled: true,
    },
    {
      id: 'assembler',
      name: 'Assembler',
      icon: 'bld_assembler',
      description: 'Assembles components into advanced components.',
      max_level: 10,
      enabled: true,
    },
  ],
  blueprints: [
    {
      id: 'refine_metal_plates',
      name: 'Metal Plating',
      icon: 'bp_refine_metal_plates',
      description: 'Presses metals into plates.',
      building_id: 'refinery',
      min_building_level: 1,
      inputs: [{ resource_id: 'metals', amount: 4 }],
      outputs: [{ resource_id: 'metal_plates', amount: 1 }],
      base_duration_sec: 30,
    },
    {
      id: 'refine_coolant_cells',
      name: 'Coolant Cell Filling',
      icon: 'bp_refine_coolant_cells',
      description: 'Fills cells with chilled water.',
      building_id: 'refinery',
      min_building_level: 2,
      inputs: [
        { resource_id: 'water', amount: 14 },
        { resource_id: 'metals', amount: 4 },
      ],
      outputs: [{ resource_id: 'coolant_cells', amount: 6 }],
      base_duration_sec: 90,
    },
  ],
  max_batch_cycles: 50,
  default_price_tolerance_permille: 20,
})

/** A routine journal entry. */
export const buildJournalEvent = fixtureBuilder(journalEventSchema, {
  id: fixtureId(501),
  event_type: 'station.mining.rig.arrived.v1',
  importance: 'info',
  description: 'Mining rig arrived at destination',
  occurred_at: '2026-03-12T15:45:49.000Z',
})

/** An empty last journal page. */
export const buildJournalEventsResponse = fixtureBuilder(journalEventsResponseSchema, {
  events: [],
  next_cursor: null,
})

/**
 * Builds the response a route sends with a status, after checking the body against the schema the
 * route contract declares for that status.
 *
 * @param route The route contract, for example `apiRoutes.station.getStation`.
 * @param status A status the contract declares.
 * @param body The body, typed by the contract's schema for that status.
 * @returns A JSON `Response`.
 */
export function routeResponse<
  Route extends RouteContract,
  Status extends keyof Route['responses'] & number,
>(route: Route, status: Status, body: z.input<Route['responses'][Status]>): Response {
  const schema: z.ZodType = route.responses[status]
  return unvalidatedJsonResponse(status, schema.parse(body))
}

/**
 * Builds the response of one journal page.
 *
 * @param page Overrides of the default empty last page.
 * @returns The `200` response of `GET /v1/journal/events`.
 */
export function journalEventsPageResponse(page: Partial<JournalEventsResponse> = {}): Response {
  return routeResponse(apiRoutes.journal.listEvents, 200, buildJournalEventsResponse(page))
}

/**
 * Builds the response of an error any request can get (`requestErrorResponses`), such as a
 * `500 internal_error`, after checking the body against its schema.
 *
 * @param status A status of `requestErrorResponses`.
 * @param body The error body.
 * @returns A JSON `Response`.
 */
export function requestErrorResponse<Status extends keyof typeof requestErrorResponses>(
  status: Status,
  body: z.input<(typeof requestErrorResponses)[Status]>,
): Response {
  const schema: z.ZodType = requestErrorResponses[status]
  return unvalidatedJsonResponse(status, schema.parse(body))
}

/**
 * Builds a JSON response without any check, for tests of how the client rejects bodies that
 * break the contract.
 *
 * @param status The HTTP status.
 * @param body Any value, sent as JSON.
 * @returns A JSON `Response`.
 */
export function unvalidatedJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * Captures what the client writes to `console.error`, which is every `ApiContractError` it
 * throws. A test that sends a body that breaks the contract calls this first, to keep the test
 * output clean and to assert on what was logged.
 *
 * @returns The `console.error` spy. The shared test teardown restores it.
 */
export function captureContractErrorLog() {
  return vi.spyOn(console, 'error').mockImplementation(() => undefined)
}
