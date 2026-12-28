import type { PaymentProvider } from '../application/ports/payments.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'

export function isShopOpen(services: Pick<AppServices, 'env' | 'payments'>): boolean {
  return services.env.SHOP_ENABLED && services.payments !== null
}

/**
 * Never inside a transaction, since the answer takes its time. The provider's message may quote the
 * request, so only its codes are logged.
 */
export async function askProvider<T>(
  services: Pick<AppServices, 'logger' | 'payments'>,
  ask: (payments: PaymentProvider) => Promise<T>,
): Promise<T> {
  if (services.payments === null) {
    throw new ApiError('payments_unavailable')
  }
  try {
    return await ask(services.payments)
  } catch (error) {
    const { type, code, statusCode, requestId } = error as Record<string, unknown>
    services.logger.error({ type, code, statusCode, requestId }, 'payment_provider_failed')
    throw new ApiError('payments_unavailable')
  }
}
