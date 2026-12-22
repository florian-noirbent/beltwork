import { apiRoutes } from '@beltwork/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatModerator } from '../application/ports/chat-moderator.js'
import { buildServerWithServices } from '../server.js'
import { seededRandom, testBotsConfig } from '../test/botFixtures.js'
import { clearTestDatabase } from '../test/testDatabase.js'
import { repositoryGameConfig } from '../test/testGameConfig.js'
import { createBot, signInBot } from './bot-accounts.js'
import { buildBotsServer } from './bots-server.js'
import { botRemoteAddress, createInjectedGameApi } from './game-api.js'

const review = vi.hoisted(() => vi.fn<ChatModerator['review']>())

// The moderator that the environment sets, as in production: here it refuses every message.
vi.mock(import('../infra/chat-moderator.js'), async (importOriginal) => ({
  ...(await importOriginal()),
  createChatModerator: () => ({ review }),
}))

describe.runIf(process.env.RUN_DB_TESTS === '1')('buildBotsServer', () => {
  beforeEach(async () => {
    await clearTestDatabase()
    review.mockReset().mockResolvedValue('refused')
  })

  /** Posts a chat message as a new bot through a server. */
  async function postAsBot({ app, services }: ReturnType<typeof buildServerWithServices>) {
    const bot = await createBot(services, testBotsConfig(), seededRandom(3))
    const api = createInjectedGameApi({
      app,
      cookie: await signInBot(services, bot.playerId, new Date(Date.now() + 60_000)),
      remoteAddress: botRemoteAddress(bot.playerId),
    })
    const response = await api.request(apiRoutes.chat.postMessage, {
      body: { body: 'Anyone selling water?' },
    })
    await app.close()
    return response.status
  }

  it('posts the messages of bots without checking them', async () => {
    expect(await postAsBot(buildBotsServer(repositoryGameConfig))).toBeLessThan(300)
    expect(review).not.toHaveBeenCalled()
  })

  it('differs from the server of the API, which checks every message', async () => {
    expect(await postAsBot(buildServerWithServices(repositoryGameConfig))).toBe(409)
    expect(review).toHaveBeenCalledOnce()
  })
})
