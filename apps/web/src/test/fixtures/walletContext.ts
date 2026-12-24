import { vi } from 'vitest'
import type { WalletContextValue } from '../../features/wallet/walletContext'

/** A loaded wallet of 5,000 credits with nothing in transit, and a `refresh` spy. */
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
