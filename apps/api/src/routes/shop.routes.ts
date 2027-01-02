import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { InvalidPaymentEventError } from '../application/ports/payments.js'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { requestLanguage } from '../i18n/request-language.js'
import { claimDailyGift } from '../services/daily-gift.service.js'
import { applyPaymentEvent } from '../services/purchase.service.js'
import {
  createCheckoutForPlayer,
  createStoreOrderForPlayer,
  getShopForPlayer,
  showDealToPlayer,
} from '../services/shop.service.js'
import {
  applyStoreNotification,
  submitStorePurchaseForPlayer,
} from '../services/store-purchase.service.js'
import {
  cancelVipForPlayer,
  createVipCheckoutForPlayer,
  createVipStoreOrderForPlayer,
} from '../services/vip.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.shop

export function registerShopRoutes(app: FastifyInstance, services: AppServices): void {
  const session = requireSession(services)

  const handleShop: ContractRouteHandler<typeof routes.getShop, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, query },
  ) => getShopForPlayer(services, auth.playerId, query.store)
  registerContractRoute(app, routes.getShop, handleShop, session)

  const handleGift: ContractRouteHandler<typeof routes.claimGift, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth },
  ) => claimDailyGift(services, auth.playerId)
  registerContractRoute(app, routes.claimGift, handleGift, session)

  const handleShow: ContractRouteHandler<typeof routes.showDeal, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth, params },
  ) => showDealToPlayer(services, auth.playerId, params.dealId)
  registerContractRoute(app, routes.showDeal, handleShow, session)

  const handleCheckout: ContractRouteHandler<typeof routes.createCheckout, ResolvedAuthSession> = (
    request,
    _reply,
    { auth, params, body },
  ) =>
    createCheckoutForPlayer(
      services,
      auth.playerId,
      params.dealId,
      body.immediate_delivery,
      requestLanguage(request),
    )
  registerContractRoute(app, routes.createCheckout, handleCheckout, session)

  const handleVipCheckout: ContractRouteHandler<
    typeof routes.createVipCheckout,
    ResolvedAuthSession
  > = (request, _reply, { auth, body }) =>
    createVipCheckoutForPlayer(
      services,
      auth.playerId,
      body.immediate_delivery,
      requestLanguage(request),
    )
  registerContractRoute(app, routes.createVipCheckout, handleVipCheckout, session)

  const handleVipCancel: ContractRouteHandler<typeof routes.cancelVip, ResolvedAuthSession> = (
    _request,
    _reply,
    { auth },
  ) => cancelVipForPlayer(services, auth.playerId)
  registerContractRoute(app, routes.cancelVip, handleVipCancel, session)

  const handleOrder: ContractRouteHandler<typeof routes.createStoreOrder, ResolvedAuthSession> = (
    request,
    _reply,
    { auth, params, body },
  ) => createStoreOrderForPlayer(services, auth.playerId, params.dealId, body.store)
  registerContractRoute(app, routes.createStoreOrder, handleOrder, session)

  const handleVipOrder: ContractRouteHandler<
    typeof routes.createVipStoreOrder,
    ResolvedAuthSession
  > = (_request, _reply, { auth, body }) =>
    createVipStoreOrderForPlayer(services, auth.playerId, body.store)
  registerContractRoute(app, routes.createVipStoreOrder, handleVipOrder, session)

  const handleStorePurchase: ContractRouteHandler<
    typeof routes.submitStorePurchase,
    ResolvedAuthSession
  > = (_request, _reply, { auth, body }) =>
    submitStorePurchaseForPlayer(services, auth.playerId, body)
  registerContractRoute(app, routes.submitStorePurchase, handleStorePurchase, session)

  registerContractRoute(app, routes.appleWebhook, async (_request, _reply, { body }) => {
    await applyStoreNotification(services, 'apple', {
      payload: body.signedPayload,
      authorization: undefined,
    })
    return { received: true }
  })

  registerContractRoute(app, routes.googleWebhook, async (request, _reply, { body }) => {
    await applyStoreNotification(services, 'google', {
      payload: body.message.data,
      authorization: request.headers.authorization,
    })
    return { received: true }
  })

  void app.register((scope, _options, done) => {
    registerStripeWebhook(scope, services)
    done()
  })
}

/** In a scope of its own, where a JSON body stays a buffer: the signature covers its bytes. */
function registerStripeWebhook(scope: FastifyInstance, services: AppServices): void {
  scope.removeContentTypeParser('application/json')
  scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) =>
    done(null, body),
  )

  registerContractRoute(scope, routes.stripeWebhook, async (request) => {
    // It also works while the store is switched off, so an open checkout still gives its contents.
    if (services.payments === null) {
      throw new ApiError('payments_unavailable')
    }
    const body: unknown = request.body
    const signature = request.headers['stripe-signature']
    if (!Buffer.isBuffer(body) || typeof signature !== 'string') {
      throw new ApiError('invalid_webhook_signature')
    }
    try {
      const event = services.payments.readEvent(body, signature)
      if (event !== null) {
        await applyPaymentEvent(services, event)
      }
    } catch (error) {
      throw error instanceof InvalidPaymentEventError
        ? new ApiError('invalid_webhook_signature')
        : error
    }
    return { received: true }
  })
}
