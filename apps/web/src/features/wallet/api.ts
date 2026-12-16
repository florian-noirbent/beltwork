import { apiRoutes } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { apiErrorCodeOf } from '../../api/errors'
import { toWallet, toWalletEntriesPage, type Wallet, type WalletEntriesPage } from './walletModels'

/**
 * The calls of the wallet. Each response is parsed with its route contract (see
 * `api/contractClient.ts` for the errors these throw). Both routes answer `404 wallet_not_found`
 * for a player created before the ledger (roadmap section 3.8), which these give as no wallet.
 */

/**
 * Loads the player's balances. The route settles the station first, so a trip that has arrived
 * at its hub has already released its credits to the wallet.
 *
 * @returns The balances, or `null` when the player has no wallet.
 */
export async function fetchWallet(): Promise<Wallet | null> {
  try {
    return toWallet(await callRoute(apiRoutes.wallet.getWallet))
  } catch (error) {
    if (apiErrorCodeOf(error) === 'wallet_not_found') {
      return null
    }
    throw error
  }
}

/**
 * Loads one page of the player's ledger entries, newest first.
 *
 * @param cursor The `nextCursor` of the previous page, or `null` for the first page.
 * @returns The page, or `null` when the player has no wallet.
 */
export async function fetchWalletEntries(
  cursor: string | null = null,
): Promise<WalletEntriesPage | null> {
  try {
    const response = await callRoute(apiRoutes.wallet.listEntries, {
      query: { cursor: cursor ?? undefined },
    })
    return toWalletEntriesPage(response)
  } catch (error) {
    if (apiErrorCodeOf(error) === 'wallet_not_found') {
      return null
    }
    throw error
  }
}
