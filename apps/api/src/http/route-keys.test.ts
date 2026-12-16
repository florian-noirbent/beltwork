import { apiRoutes, type RouteContract } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { routeKey, streamRouteKeys } from './route-keys.js'

describe('streamRouteKeys', () => {
  it('gives the live update stream, the one route whose contract is a stream', () => {
    expect([...streamRouteKeys()]).toEqual([`GET ${apiRoutes.stream.open.path}`])
  })

  it('keys the stream routes of the contracts it is given', () => {
    const routes: RouteContract[] = [
      { method: 'GET', path: '/a', summary: 'a', stream: true, responses: {} },
      { method: 'GET', path: '/b', summary: 'b', responses: {} },
    ]
    expect([...streamRouteKeys(routes)]).toEqual([routeKey('GET', '/a')])
  })
})
