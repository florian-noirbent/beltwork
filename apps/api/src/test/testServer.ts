import { allowAllChatModerator } from '../infra/chat-moderator.js'
import { buildServer, buildServerWithServices } from '../server.js'
import type { BuildServerOptions } from '../types/api.js'
import { createTestClock } from './testClock.js'
import { testGameConfig } from './testGameConfig.js'

/**
 * Server options for tests: the repository's game config, a test clock standing at
 * `TEST_CLOCK_START`, a chat moderator that allows every message, and any overrides. A test that moves time passes its own `clock`.
 *
 * @param overrides Dependencies to replace, such as `checkReadiness`.
 * @returns Complete server options.
 */
function testServerOptions(overrides: Partial<BuildServerOptions>): BuildServerOptions {
  return {
    ...testGameConfig,
    clock: createTestClock(),
    chatModerator: allowAllChatModerator,
    ...overrides,
  }
}

/**
 * Same as `buildServer`, with the test game config injected.
 *
 * @param overrides Dependencies to replace.
 * @returns Configured Fastify server instance.
 */
export function buildTestServer(overrides: Partial<BuildServerOptions> = {}) {
  return buildServer(testServerOptions(overrides))
}

/**
 * Same as `buildServerWithServices`, with the test game config injected.
 *
 * @param overrides Dependencies to replace.
 * @returns Configured Fastify server instance and its services.
 */
export function buildTestServerWithServices(overrides: Partial<BuildServerOptions> = {}) {
  return buildServerWithServices(testServerOptions(overrides))
}
