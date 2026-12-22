import { allowAllChatModerator } from '../infra/chat-moderator.js'
import { buildServerWithServices } from '../server.js'
import type { BuildServerOptions } from '../types/api.js'

/**
 * The API's server as the bots process needs it: only bots post through it, so their chat messages
 * are not checked, and the metrics of the shared world are left to the API.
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
