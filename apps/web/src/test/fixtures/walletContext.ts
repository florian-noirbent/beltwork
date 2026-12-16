import { vi } from 'vitest'
import type { WalletContextValue } from '../../features/wallet/walletContext'

/**
 * Builds a complete, typed wallet context value for component tests: a loaded wallet of 5,000
 * credits with nothing in transit, and a `refresh` spy.
 *
 * @param overrides Fields that replace the defaults.
 * @returns Wallet context value accepted by `WalletContext.Provider`.
 */
export function buildWalletContextValue(
  overrides: Partial<WalletContextValue> = {},
): WalletContextValue {
  return {
    status: 'ready',
    wallet: { balanceCredits: 5_000, inTransitCredits: 0 },
    refresh: vi.fn(),
    ...overrides,
  }
}
