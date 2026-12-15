import type { FastifyInstance } from 'fastify'

/**
 * The slot that {@link buildStorage} uses by default: free in every test that builds mining docks
 * in slot 1.
 */
export const TEST_STORAGE_SLOT = 2

/**
 * The slot that {@link buildReactor} uses by default: free in every test that builds mining docks
 * in slot 1 and storage in slot 2.
 */
export const TEST_REACTOR_SLOT = 3

/**
 * Builds a building on the station of a session through `POST /v1/station/buildings`.
 *
 * @param app The test server.
 * @param cookie The session cookie pair of the player.
 * @param buildingType The building id in `buildings.json`.
 * @param slotIndex The slot to build in.
 * @throws Error when the build is refused.
 */
async function build(
  app: FastifyInstance,
  cookie: string,
  buildingType: string,
  slotIndex: number,
): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/station/buildings',
    headers: { cookie },
    payload: { building_type: buildingType, slot_index: slotIndex },
  })
  if (response.statusCode !== 200) {
    throw new Error(`building ${buildingType} failed with ${response.statusCode}: ${response.body}`)
  }
}

/**
 * Builds storage on the station of a session. A station without storage has no capacity, so its
 * starting kit puts it over capacity, and a mining launch is refused with `storage_full` (ADR-0007,
 * section 8).
 *
 * @param app The test server.
 * @param cookie The session cookie pair of the player.
 * @param slotIndex The slot to build in.
 * @throws Error when the build is refused.
 */
export async function buildStorage(
  app: FastifyInstance,
  cookie: string,
  slotIndex: number = TEST_STORAGE_SLOT,
): Promise<void> {
  await build(app, cookie, 'storage', slotIndex)
}

/**
 * Builds a fusion reactor on the station of a session. A station without a generator generates no
 * power, so while `station_constraints.launch_power_check` is on a mining launch is refused with
 * `insufficient_power` (ADR-0007, section 10). The reactor burns the water of the starting kit, 0.05
 * units per second, and gives its dry baseline once the water is gone, which carries a launch too.
 *
 * @param app The test server.
 * @param cookie The session cookie pair of the player.
 * @param slotIndex The slot to build in.
 * @throws Error when the build is refused.
 */
export async function buildReactor(
  app: FastifyInstance,
  cookie: string,
  slotIndex: number = TEST_REACTOR_SLOT,
): Promise<void> {
  await build(app, cookie, 'fusion_reactor', slotIndex)
}

/**
 * Builds what a new station needs before its first mining launch besides the docks: storage, for
 * the room of the starting kit, and a reactor, for the power of the docks. Tests that launch a rig
 * call it first.
 *
 * @param app The test server.
 * @param cookie The session cookie pair of the player.
 * @throws Error when a build is refused.
 */
export async function buildLaunchSupport(app: FastifyInstance, cookie: string): Promise<void> {
  await buildStorage(app, cookie)
  await buildReactor(app, cookie)
}
