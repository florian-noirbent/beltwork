import { allowAllChatModerator } from '../infra/chat-moderator.js'
import { buildServerWithServices } from '../server.js'
import type { BuildServerOptions } from '../types/api.js'

/**
 * The API's server without the check of chat messages, since only bots post through it, and without
 * the metrics of the shared world.
 */
export function buildBotsServer(
  options: Omit<BuildServerOptions, 'chatModerator' | 'reportsWorldMetrics'>,
) {
  return buildServerWithServices({
    ...options,
    chatModerator: allowAllChatModerator,
    reportsWorldMetrics: false,
  })
}
