import type { StorePurchaseResponse } from '@beltwork/contracts'
import { apiErrorCodeOf } from '../../api/errors'
import type { AppStorePurchase } from '../../native/appStore'
import { openStoreOrder, submitStorePurchase } from './api'
import type { ShopProduct } from './shopModels'

/**
 * - `delivered`: the player has it;
 * - `pending`: the store or the API still has to confirm it, and the API then delivers it;
 * - `refused`: nothing was given, and the store returns the money;
 * - `other_player`: the store account of the phone has it already, for another player;
 * - `unknown`: the API does not recognize the payment, which only support can settle;
 * - `cancelled`: the player closed the payment sheet.
 */
export type AppPurchaseOutcome =
  StorePurchaseResponse['status'] | 'other_player' | 'unknown' | 'cancelled'

type SubmitOutcome = Exclude<AppPurchaseOutcome, 'cancelled'>

/** Only the phone apps load the code of the stores. */
const loadStore = () => import('../../native/appStore')

let ongoing: { key: string; outcome: Promise<AppPurchaseOutcome> } | null = null

/**
 * Orders a product, lets the player pay it in the store of the phone, and has the API deliver it. A
 * purchase of it that still runs is the answer to a second call, so that nobody pays twice.
 */
export function buyInApp(product: ShopProduct): Promise<AppPurchaseOutcome> {
  const key = product.kind === 'vip' ? 'vip' : product.deal.id
  if (ongoing?.key === key) {
    return ongoing.outcome
  }
  const outcome = buy(product).finally(() => {
    if (ongoing?.outcome === outcome) {
      ongoing = null
    }
  })
  ongoing = { key, outcome }
  return outcome
}

async function buy(product: ShopProduct): Promise<AppPurchaseOutcome> {
  const { appStore, buyFromStore, readStorePurchases } = await loadStore()
  const order = await openStoreOrder(product, appStore)
  const bought = await buyFromStore(
    order.store_product_id,
    product.kind === 'vip',
    order.order_token,
  )
  switch (bought) {
    case 'cancelled':
      return 'cancelled'
    case 'pending':
      // Google already lists it, so the API learns that a payment is under way.
      await submitAll().catch(() => undefined)
      return 'pending'
    case 'owned': {
      const owned = (await readStorePurchases()).find(
        ({ storeProductId }) => storeProductId === order.store_product_id,
      )
      return owned === undefined ? 'other_player' : submitPaid(owned)
    }
    default:
      return submitPaid(bought)
  }
}

function submitPaid(purchase: AppStorePurchase): Promise<SubmitOutcome> {
  return submit(purchase).catch((error: unknown) => {
    // It stays unfinished and is submitted again, and the store tells the API too.
    console.error('the purchase could not be submitted', error)
    return 'pending'
  })
}

const submissions = new Map<string, Promise<SubmitOutcome>>()

/**
 * Rejects when the API cannot check the purchase now, which then stays unfinished. Google's side of
 * the plugin tells of a new purchase twice, so a submission that still runs answers both.
 */
function submit(purchase: AppStorePurchase): Promise<SubmitOutcome> {
  const { transactionId } = purchase
  const running = submissions.get(transactionId)
  if (running !== undefined) {
    return running
  }
  const submission = submitToApi(purchase).finally(() => submissions.delete(transactionId))
  submissions.set(transactionId, submission)
  return submission
}

async function submitToApi(purchase: AppStorePurchase): Promise<SubmitOutcome> {
  const { appStore, finishStorePurchase } = await loadStore()
  let status: SubmitOutcome
  try {
    status = (await submitStorePurchase(appStore, purchase)).status
  } catch (error) {
    switch (apiErrorCodeOf(error)) {
      case 'purchase_of_another_player':
        // The API has dealt with it for the player who ordered it.
        status = 'other_player'
        break
      case 'purchase_not_recognized':
        return 'unknown'
      default:
        throw error
    }
  }
  if (status !== 'pending' && purchase.isUnfinished) {
    await finishStorePurchase(purchase).catch((error: unknown) => {
      console.error('the purchase could not be finished', error)
    })
  }
  return status
}

/**
 * Submits every purchase of the phone's store account. Answers whether the player has one of them, and
 * rejects when they have none and one could not be checked.
 */
async function submitAll(): Promise<boolean> {
  const { readStorePurchases } = await loadStore()
  let hasDelivered = false
  let failure: Error | null = null
  for (const purchase of await readStorePurchases()) {
    try {
      hasDelivered = (await submit(purchase)) === 'delivered' || hasDelivered
    } catch (error) {
      failure = new Error('a purchase could not be submitted', { cause: error })
    }
  }
  if (!hasDelivered && failure !== null) {
    throw failure
  }
  return hasDelivered
}

/** The buyer asks for what they bought before, for example with another phone. */
export async function restoreAppPurchases(): Promise<boolean> {
  await (await loadStore()).reloadStorePurchases()
  return submitAll()
}

/**
 * Submits what is paid when the game starts and each time the player comes back to it, and what the
 * store tells of. Answers how to stop.
 */
export function followAppPurchases(onDelivered: () => void): () => void {
  let isStopped = false
  let stopWatching: (() => void) | undefined
  const report = (submission: Promise<boolean>) => {
    submission.then(
      (hasDelivered) => {
        if (hasDelivered && !isStopped) {
          onDelivered()
        }
      },
      (error: unknown) => console.error('the purchases could not be submitted', error),
    )
  }
  const submitOnReturn = () => {
    // The payment sheet also hides the game, and its purchase is submitted anyway.
    if (document.visibilityState === 'visible' && ongoing === null) {
      report(submitAll())
    }
  }
  const start = async () => {
    const { watchStorePurchases } = await loadStore()
    if (isStopped) {
      return false
    }
    stopWatching = watchStorePurchases((purchase) => {
      report(submit(purchase).then((outcome) => outcome === 'delivered'))
    })
    return submitAll()
  }
  report(start())
  document.addEventListener('visibilitychange', submitOnReturn)
  return () => {
    isStopped = true
    document.removeEventListener('visibilitychange', submitOnReturn)
    stopWatching?.()
  }
}
