import type { FastifyInstance } from 'fastify'

/**
 * The slot that {@link buildStorage} uses by default: free in every test that builds mining docks
 * in slot 1.
 */
export const TEST_STORAGE_SLOT = 2

/**
 * Builds storage on the station of a session through `POST /v1/station/buildings`. A station
 * without storage has no capacity, so its starting kit puts it over capacity, and a mining launch
 * is refused with `storage_full` (ADR-0007, section 8). Tests that launch a rig build storage first.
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
  const response = await app.inject({
    method: 'POST',
    url: '/v1/station/buildings',
    headers: { cookie },
    payload: { building_type: 'storage', slot_index: slotIndex },
  })
  if (response.statusCode !== 200) {
    throw new Error(`building storage failed with ${response.statusCode}: ${response.body}`)
  }
}
