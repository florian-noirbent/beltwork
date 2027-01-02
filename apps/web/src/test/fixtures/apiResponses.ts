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
 * API response fixtures, built from the schemas of `@beltwork/contracts`. Every builder parses its
 * result with the contract schema, so a fixture that the API could not send fails the test that
 * builds it.
 */

/** Response ids must be UUID-shaped. */
export function fixtureId(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`
}

export function fixtureBuilder<Schema extends z.ZodType<object, object>>(
  schema: Schema,
  defaults: NoInfer<z.input<Schema>>,
): (overrides?: Partial<z.input<Schema>>) => z.output<Schema> {
  return (overrides = {}) => schema.parse({ ...defaults, ...overrides })
}

const buildAuthProfile = fixtureBuilder(authProfileSchema, {
  id: fixtureId(1),
  display_name: 'Calm Prospector 0421',
  auth_type: 'guest',
  email: '',
  google_linked: false,
  google_linked_email: '',
  apple_linked: false,
  apple_linked_email: '',
  has_password: false,
  portrait: 1,
})

export function buildAuthenticatedSession(profile: Partial<AuthProfile> = {}) {
  return authenticatedSessionResponseSchema.parse({
    authenticated: true,
    profile: buildAuthProfile(profile),
  })
}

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

/** Metal Plating in its first cycle, at full speed. */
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
 * 128 metals and 261 seconds, with no unmet prerequisite, constraint effect or life support gate.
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
 * At full speed, with storage a quarter full, water burning, and life support that allows factory
 * level 2.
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
  started_at: '2026-03-12T17:00:00.000Z',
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

/** No building, one rig and no operation. */
export const buildStationSnapshotResponse = fixtureBuilder(stationSnapshotResponseSchema, {
  id: fixtureId(101),
  x: 140,
  y: -25,
  course: null,
  inventory: [],
  buildings: [],
  buildable_buildings: [],
  mining_rig_capacity: 1,
  docks_mining_rate_units_per_min: 60,
  mining_rig: { cargo_units: 600, move_speed_units_per_min: 300 },
  freighter_capacity: 0,
  drift: null,
  active_mining_operations: [],
  construction_queue: { capacity: 0, jobs: [] },
  mining_queue: { capacity: 0, trips: [] },
  status: buildStationStatus(),
  next_change_at: null,
  tier: {
    tier: 1,
    name: 'Outpost',
    total_levels: 3,
    min_total_levels: 0,
    next: { name: 'Settlement', min_total_levels: 12 },
  },
})

export const buildMapStation = fixtureBuilder(mapStationSchema, {
  id: fixtureId(101),
  x: 140,
  y: -25,
  course: null,
  name: 'Calm Prospector 0421',
  tier: 1,
  help_request: null,
})

/** Only its position is known. */
export const buildUnscannedAsteroid = fixtureBuilder(unscannedMapAsteroidSchema, {
  id: fixtureId(401),
  x: 300,
  y: 200,
  is_scanned: false,
  positioned_at: '2026-01-01T00:00:00.000Z',
  drift: { x: 0, y: 0 },
  occupied_until: null,
})

export const buildScannedAsteroid = fixtureBuilder(scannedMapAsteroidSchema, {
  id: fixtureId(401),
  x: 300,
  y: 200,
  is_scanned: true,
  positioned_at: '2026-01-01T00:00:00.000Z',
  drift: { x: 0, y: 0 },
  occupied_until: null,
  name: 'Carbonaceous Chunk',
  yield_multiplier: 1,
  composition: { water: 0.5, carbon_materials: 0.5 },
  template_id: 'carbonaceous_chunk',
  scanned_remaining_units: 1200,
  scanned_at: '2026-03-12T17:00:00.000Z',
})

export const buildMapHub = fixtureBuilder(mapHubSchema, {
  id: 'ares_depot',
  name: 'Ares Freight Depot',
  operator: 'mars',
  x: 1500,
  y: 0,
})

/** The default bounds and no station, hub or asteroid. */
export const buildMapSnapshotResponse = fixtureBuilder(mapSnapshotResponseSchema, {
  world_bounds: { min_x: 0, max_x: 10000, min_y: 0, max_y: 10000 },
  stations: [],
  hubs: [],
  asteroids: [],
  scan_area: { x: 140, y: -25, range_units: 1200 },
  cycler: null,
})

/**
 * Some names differ on purpose from the id in title case (`water` is "Water Ice"), and
 * `max_batch_cycles` and `default_price_tolerance_permille` differ from the game config, so a test
 * can tell a catalog value from a hard-coded one.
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
  metadata: {},
  occurred_at: '2026-03-12T15:45:49.000Z',
})

export const buildJournalEventsResponse = fixtureBuilder(journalEventsResponseSchema, {
  events: [],
  next_cursor: null,
})

/** Checks the body against the schema that the route declares for the status. */
export function routeResponse<
  Route extends RouteContract,
  Status extends keyof Route['responses'] & number,
>(route: Route, status: Status, body: z.input<Route['responses'][Status]>): Response {
  const schema: z.ZodType = route.responses[status]
  return unvalidatedJsonResponse(status, schema.parse(body))
}

export function journalEventsPageResponse(page: Partial<JournalEventsResponse> = {}): Response {
  return routeResponse(apiRoutes.journal.listEvents, 200, buildJournalEventsResponse(page))
}

/**
 * For the errors that any request can get (`requestErrorResponses`), checked against their schema.
 */
export function requestErrorResponse<Status extends keyof typeof requestErrorResponses>(
  status: Status,
  body: z.input<(typeof requestErrorResponses)[Status]>,
): Response {
  const schema: z.ZodType = requestErrorResponses[status]
  return unvalidatedJsonResponse(status, schema.parse(body))
}

/** For tests of how the client rejects bodies that break the contract. */
export function unvalidatedJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/**
 * Captures what the client writes to `console.error` for every `ApiContractError`. A test that
 * sends a body that breaks the contract calls this first.
 */
export function captureContractErrorLog() {
  return vi.spyOn(console, 'error').mockImplementation(() => undefined)
}
