/**
 * The link that opens the market page on one hub (`/market?hub=<id>`), with its commodities and
 * its trip builder. The hub panel of the map uses it, and the market page reads the parameter.
 */

/** The query parameter that names the hub whose trip builder is open (`/market?hub=<id>`). */
export const MARKET_HUB_PARAM = 'hub'

/**
 * The address of the market page with the trip builder of a hub open.
 *
 * @param hubId The hub.
 * @returns The path with its query string.
 */
export function marketHubPath(hubId: string): string {
  return `/market?${new URLSearchParams({ [MARKET_HUB_PARAM]: hubId }).toString()}`
}
