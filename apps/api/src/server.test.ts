import { describe, expect, it } from 'vitest'
import { buildServer } from './server.js'

describe('buildServer', () => {
  it('no longer serves the removed /v1/factories routes', async () => {
    const app = buildServer({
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
