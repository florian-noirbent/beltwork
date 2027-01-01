import { apiRoutes, type HelpResponse, type SendHelpResponse } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import type { HelpCrate, HelpRequest } from '../../types/app'
import { toHelpCrate, toHelpRequest } from '../station/snapshotMapping'

export type IncomingCrate = HelpCrate & {
  /** `null` when the sender has deleted their account. */
  senderName: string | null
  arriveAtMs: number
}

/** What the control tower shows of the help crates (ADR-0023). */
export type HelpState = {
  beltReputation: number
  /** To pick one from. Empty while a request is open and until the next one. */
  options: HelpCrate[]
  request: HelpRequest | null
  nextRequestAtMs: number | null
  /** That the player may still make today. */
  requestsLeft: number
  incoming: IncomingCrate[]
}

function toHelpState(response: HelpResponse): HelpState {
  return {
    beltReputation: response.belt_reputation,
    options: response.options.map(toHelpCrate),
    request: response.request && toHelpRequest(response.request),
    nextRequestAtMs:
      response.next_request_at === null ? null : Date.parse(response.next_request_at),
    requestsLeft: response.requests_left,
    incoming: response.incoming.map((crate) => ({
      ...toHelpCrate(crate),
      senderName: crate.sender_name,
      arriveAtMs: Date.parse(crate.arrive_at),
    })),
  }
}

export async function fetchHelp(): Promise<HelpState> {
  return toHelpState(await callRoute(apiRoutes.help.getHelp))
}

export async function requestHelp(optionId: string): Promise<HelpState> {
  return toHelpState(
    await callRoute(apiRoutes.help.createRequest, { body: { option_id: optionId } }),
  )
}

export async function withdrawHelpRequest(): Promise<HelpState> {
  return toHelpState(await callRoute(apiRoutes.help.withdrawRequest))
}

/** The same request and key send one crate, however often they are tried. */
export function sendHelpCrate(
  requestId: string,
  idempotencyKey: string,
): Promise<SendHelpResponse> {
  return callRoute(apiRoutes.help.sendHelp, { params: { id: requestId }, idempotencyKey })
}
