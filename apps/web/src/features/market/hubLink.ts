/** `/market?hub=<id>` opens the market page on one hub. */

export const MARKET_HUB_PARAM = 'hub'

export function marketHubPath(hubId: string): string {
  return `/market?${new URLSearchParams({ [MARKET_HUB_PARAM]: hubId }).toString()}`
}
