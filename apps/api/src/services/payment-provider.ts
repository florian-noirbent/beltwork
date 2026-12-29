import type { AppStore, ShopStore } from '@beltwork/contracts'
import type { AppStoreProvider } from '../application/ports/app-stores.js'
import {
  InvalidPaymentEventError,
  type PaymentProvider,
  type SubscriptionProvider,
} from '../application/ports/payments.js'
import { ApiError } from '../errors/api-error.js'
import type { AppServices } from '../types/api.js'

type Providers = Pick<AppServices, 'logger' | 'payments' | 'appStores'>

/** Whether a store sells now. One that does not still delivers what was paid. */
export function isShopOpen(
  services: Pick<AppServices, 'env' | 'payments' | 'appStores'>,
  store: ShopStore,
): boolean {
  const { env, payments, appStores } = services
  switch (store) {
    case 'web':
      return env.SHOP_ENABLED && payments !== null
    case 'apple':
      return env.APPLE_STORE_ENABLED && appStores.apple !== null
    case 'google':
      return env.GOOGLE_PLAY_ENABLED && appStores.google !== null
  }
}

/** Asks Stripe. */
export function askProvider<T>(
  services: Providers,
  ask: (payments: PaymentProvider) => Promise<T>,
): Promise<T> {
  return askAny(services, 'web', services.payments, ask)
}

export function askAppStore<T>(
  services: Providers,
  store: AppStore,
  ask: (provider: AppStoreProvider) => Promise<T>,
): Promise<T> {
  return askAny(services, store, services.appStores[store], ask)
}

/** Asks whoever charges the subscriptions of a store. */
export function askSubscriptionProvider<T>(
  services: Providers,
  store: ShopStore,
  ask: (provider: SubscriptionProvider) => Promise<T>,
): Promise<T> {
  return store === 'web' ? askProvider(services, ask) : askAppStore(services, store, ask)
}

/**
 * Never inside a transaction, since the answer takes its time. The provider's message may quote the
 * request, so only its codes are logged.
 */
async function askAny<P, T>(
  services: Pick<AppServices, 'logger'>,
  store: ShopStore,
  provider: P | null,
  ask: (provider: P) => Promise<T>,
): Promise<T> {
  if (provider === null) {
    throw new ApiError('payments_unavailable')
  }
  try {
    return await ask(provider)
  } catch (error) {
    if (error instanceof InvalidPaymentEventError) {
      throw new ApiError('invalid_webhook_signature')
    }
    const { name, type, code, statusCode, requestId } = error as Record<string, unknown>
    services.logger.error(
      { store, name, type, code, statusCode, requestId },
      'payment_provider_failed',
    )
    throw new ApiError('payments_unavailable')
  }
}
