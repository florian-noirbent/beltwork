import { apiRoutes } from '@beltwork/contracts'
import { callRoute } from '../../api/contractClient'
import { apiErrorCodeOf } from '../../api/errors'
import { toWallet, toWalletEntriesPage, type Wallet, type WalletEntriesPage } from './walletModels'

/**
 * The route settles the station first, so a trip that has arrived has already released its credits.
 * `null` for a player created before the ledger.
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
