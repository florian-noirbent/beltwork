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

/** How `GameApi.advanceClockUntil` moves the clock: by steps, and how many at most. */
export type ClockStepping = { stepSeconds: number; maxSteps: number }

/**
 * What the tests read from the API, and the test clock they move. The tests play through the web
 * app; they read the API only to decide what to do next (which asteroid is closest, whether the
 * station holds enough to build) and to move the clock, which no page can.
 *
 * It sends the requests of `request`, which should be `page.request`: it shares the cookies of
 * the page, so the API answers for the player the page signed in.
 */
export class GameApi {
  constructor(private readonly request: APIRequestContext) {}

  /** `GET /v1/station`, settled to the API's time. */
  station(): Promise<StationSnapshotResponse> {
    return this.get('/v1/station')
  }

  /** `GET /v1/map`, with the scan area of the player's station. */
  map(): Promise<MapSnapshotResponse> {
    return this.get('/v1/map')
  }

  /** `GET /v1/catalog`: resources, buildings and blueprints of the game config. */
  catalog(): Promise<CatalogResponse> {
    return this.get('/v1/catalog')
  }

  /** `GET /v1/objectives`: the guided first session with the player's progress. */
  objectives(): Promise<ObjectivesResponse> {
    return this.get('/v1/objectives')
  }

  /** `GET /v1/hubs`: the hubs with their commodities, as the market page lists them. */
  hubs(): Promise<HubsResponse> {
    return this.get('/v1/hubs')
  }

  /** `GET /v1/wallet`: the player's balance. */
  wallet(): Promise<WalletResponse> {
    return this.get('/v1/wallet')
  }

  /**
   * Moves the API clock forward (`POST /v1/test/clock/advance`). The browser keeps real time, so a
   * page shows the change only once it loads again.
   *
   * @param seconds Whole seconds to add.
   * @returns The API's time after the advance.
   */
  async advanceClock(seconds: number): Promise<AdvanceTestClockResponse> {
    const response = await this.request.post(`${apiUrl}/v1/test/clock/advance`, {
      data: { seconds },
    })
    return parsed<AdvanceTestClockResponse>(response, 'POST /v1/test/clock/advance')
  }

  /**
   * Moves the clock forward one step at a time until `isDone` holds, which it checks before each
   * step. The game may pass the condition by up to one step, as a player who came back late would.
   *
   * @param description What the test waits for, for the error message.
   * @param isDone Reads the API and tells whether the wait is over.
   * @param stepping Length of a step and the most steps to take.
   * @throws Error when `isDone` still fails after `maxSteps` steps.
   */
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
 * The JSON body of a successful response. The type is the route's contract in
 * `@beltwork/contracts`, which the API's own contract test checks every response against.
 *
 * @throws Error naming the route, the status and the body when the status is not 2xx.
 */
async function parsed<T>(response: APIResponse, route: string): Promise<T> {
  if (!response.ok()) {
    throw new Error(`${route} answered ${response.status()}: ${await response.text()}`)
  }
  return (await response.json()) as T
}
