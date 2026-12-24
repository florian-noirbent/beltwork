import type {
  AdvanceTestClockResponse,
  CatalogResponse,
  HubsResponse,
  MapSnapshotResponse,
  ObjectivesResponse,
  StationSnapshotResponse,
  WalletResponse,
} from '@beltwork/contracts'
import type { APIRequestContext, APIResponse } from '@playwright/test'
import { apiUrl } from './environment'

/** By steps, and how many at most. */
export type ClockStepping = { stepSeconds: number; maxSteps: number }

/**
 * What the tests read from the API, and the test clock they move. The tests play through the web
 * app: they read the API only to decide what to do next. `request` should be `page.request`, which
 * shares the cookies of the page.
 */
export class GameApi {
  constructor(private readonly request: APIRequestContext) {}

  station(): Promise<StationSnapshotResponse> {
    return this.get('/v1/station')
  }

  map(): Promise<MapSnapshotResponse> {
    return this.get('/v1/map')
  }

  catalog(): Promise<CatalogResponse> {
    return this.get('/v1/catalog')
  }

  objectives(): Promise<ObjectivesResponse> {
    return this.get('/v1/objectives')
  }

  hubs(): Promise<HubsResponse> {
    return this.get('/v1/hubs')
  }

  wallet(): Promise<WalletResponse> {
    return this.get('/v1/wallet')
  }

  /** The browser keeps real time, so a page shows the change only once it loads again. */
  async advanceClock(seconds: number): Promise<AdvanceTestClockResponse> {
    const response = await this.request.post(`${apiUrl}/v1/test/clock/advance`, {
      data: { seconds },
    })
    return parsed<AdvanceTestClockResponse>(response, 'POST /v1/test/clock/advance')
  }

  /** Checks `isDone` before each step, so the game may pass the condition by up to one step. */
  async advanceClockUntil(
    description: string,
    isDone: () => Promise<boolean>,
    { stepSeconds, maxSteps }: ClockStepping,
  ): Promise<void> {
    for (let step = 0; step < maxSteps; step += 1) {
      if (await isDone()) {
        return
      }
      await this.advanceClock(stepSeconds)
    }
    if (!(await isDone())) {
      throw new Error(`${description}: not done after ${maxSteps} steps of ${stepSeconds} s`)
    }
  }

  private async get<T>(path: string): Promise<T> {
    return parsed<T>(await this.request.get(`${apiUrl}${path}`), `GET ${path}`)
  }
}

/**
 * The type is the route's contract, which the API's own contract test checks every response
 * against.
 */
async function parsed<T>(response: APIResponse, route: string): Promise<T> {
  if (!response.ok()) {
    throw new Error(`${route} answered ${response.status()}: ${await response.text()}`)
  }
  return (await response.json()) as T
}
