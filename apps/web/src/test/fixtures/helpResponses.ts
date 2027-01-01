import type { HelpResponse, OpenHelpRequest } from '@beltwork/contracts'
import type { HelpRequest } from '../../types/app'
import { toHelpRequest } from '../../features/station/snapshotMapping'
import { fixtureId } from './apiResponses'

export function buildOpenHelpRequest(change: Partial<OpenHelpRequest> = {}): OpenHelpRequest {
  return {
    id: fixtureId(901),
    resources: [
      { resource_key: 'metals', amount: 60 },
      { resource_key: 'water', amount: 40 },
    ],
    reputation: 3_200,
    expires_at: '2100-01-01T00:00:00.000Z',
    ...change,
  }
}

/** As the map page holds it. */
export function buildHelpRequest(change: Partial<HelpRequest> = {}): HelpRequest {
  return { ...toHelpRequest(buildOpenHelpRequest()), ...change }
}

/** Three crates to pick from. */
export function buildHelpResponse(change: Partial<HelpResponse> = {}): HelpResponse {
  const { resources, reputation } = buildOpenHelpRequest()
  return {
    belt_reputation: 12_400,
    options: [
      { id: 'option-1', resources, reputation },
      {
        id: 'option-2',
        resources: [{ resource_key: 'conductors', amount: 90 }],
        reputation: 2_900,
      },
      {
        id: 'option-3',
        resources: [{ resource_key: 'carbon_materials', amount: 75 }],
        reputation: 2_400,
      },
    ],
    request: null,
    next_request_at: null,
    requests_left: 2,
    incoming: [],
    ...change,
  }
}
