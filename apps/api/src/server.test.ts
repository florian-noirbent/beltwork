import { describe, expect, it } from 'vitest'
import { buildServer } from './server.js'
import { testGameConfig } from './test/testGameConfig.js'

describe('buildServer', () => {
  it('no longer serves the removed /v1/factories routes', async () => {
    const app = buildServer({
      ...testGameConfig,
      checkReadiness: async () => {},
    })

    const response = await app.inject({
      method: 'POST',
      url: '/v1/factories/factory-1/catch-up',
      payload: { elapsed_seconds: 60 },
    })

    expect(response.statusCode).toBe(404)
  })
})
