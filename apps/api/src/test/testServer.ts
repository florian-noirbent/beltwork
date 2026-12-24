import { allowAllChatModerator } from '../infra/chat-moderator.js'
import { buildServer, buildServerWithServices } from '../server.js'
import type { BuildServerOptions } from '../types/api.js'
import { createTestClock } from './testClock.js'
import { testGameConfig } from './testGameConfig.js'

/** The clock stands at `TEST_CLOCK_START`, and the chat moderator allows every message. */
function testServerOptions(overrides: Partial<BuildServerOptions>): BuildServerOptions {
  return {
    ...testGameConfig,
    clock: createTestClock(),
    chatModerator: allowAllChatModerator,
    ...overrides,
  }
}

export function buildTestServer(overrides: Partial<BuildServerOptions> = {}) {
  return buildServer(testServerOptions(overrides))
}

export function buildTestServerWithServices(overrides: Partial<BuildServerOptions> = {}) {
  return buildServerWithServices(testServerOptions(overrides))
}
