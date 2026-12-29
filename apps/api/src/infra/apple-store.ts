import {
  APIError,
  APIException,
  AppStoreServerAPIClient,
  AutoRenewStatus,
  Environment,
  InAppOwnershipType,
  SignedDataVerifier,
  Status,
  Type,
  VerificationException,
  VerificationStatus,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
} from '@apple/app-store-server-library'
import type {
  AppStoreProvider,
  StoreNotification,
  StorePurchase,
  StorePurchaseRef,
} from '../application/ports/app-stores.js'
import { InvalidPaymentEventError, type SubscriptionState } from '../application/ports/payments.js'
import type { Env } from '../env-schema.js'
import { StoreRequestError } from './store-request-error.js'

/**
 * "Apple Root CA - G3" of https://www.apple.com/certificateauthority/, which every signature of the
 * App Store leads to.
 */
const APPLE_ROOT_CA_G3 = `
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==`

/** Apple's other 404 answers ask to try again, or tell of a wrong setting. */
const UNKNOWN_TRANSACTION_ERRORS: readonly unknown[] = [
  APIError.ACCOUNT_NOT_FOUND,
  APIError.ORIGINAL_TRANSACTION_ID_NOT_FOUND,
  APIError.TRANSACTION_ID_NOT_FOUND,
  APIError.INVALID_TRANSACTION_ID,
  APIError.INVALID_ORIGINAL_TRANSACTION_ID,
]

/** One of Apple's two worlds: the real one, or the sandbox where nothing is charged. */
export type AppleEnvironment = {
  readonly isTest: boolean
  readonly api: Pick<AppStoreServerAPIClient, 'getTransactionInfo' | 'getAllSubscriptionStatuses'>
  readonly verifier: Pick<
    SignedDataVerifier,
    'verifyAndDecodeTransaction' | 'verifyAndDecodeRenewalInfo' | 'verifyAndDecodeNotification'
  >
}

type Subscription = {
  isTest: boolean
  status: Status | number | undefined
  transaction: JWSTransactionDecodedPayload
  renewal: JWSRenewalInfoDecodedPayload
}

/**
 * Apple's In-App Purchase, read through the App Store Server API. A purchase is looked up among the
 * real ones first and then among the test ones, as Apple advises: its reviewers use test money.
 */
export class AppleStore implements AppStoreProvider {
  readonly canStopCharges = false
  readonly returnsUnconfirmed = false

  constructor(private readonly environments: readonly AppleEnvironment[]) {}

  async readPurchase({ billing, transactionId }: StorePurchaseRef): Promise<StorePurchase | null> {
    if (billing === 'monthly') {
      const subscription = await this.findSubscription(transactionId)
      return subscription === null
        ? null
        : toPurchase(subscription.transaction, 'paid', subscription.isTest)
    }
    return this.findFirst(async ({ api, verifier, isTest }) => {
      const { signedTransactionInfo } = await api.getTransactionInfo(transactionId)
      if (signedTransactionInfo === undefined) {
        return null
      }
      const transaction = await verifier.verifyAndDecodeTransaction(signedTransactionInfo)
      return transaction.type === Type.CONSUMABLE
        ? toPurchase(transaction, isRevoked(transaction) ? 'void' : 'paid', isTest)
        : null
    })
  }

  async readSubscription(subscriptionId: string): Promise<SubscriptionState> {
    const subscription = await this.findSubscription(subscriptionId)
    if (subscription === null) {
      // The history of a test account can be cleared.
      return {
        subscriptionId,
        purchaseId: null,
        customerId: null,
        status: 'ended',
        paidUntil: null,
        paymentId: null,
      }
    }
    const { status, transaction, renewal } = subscription
    const paidUntil =
      status === Status.BILLING_GRACE_PERIOD
        ? (renewal.gracePeriodExpiresDate ?? transaction.expiresDate)
        : transaction.expiresDate
    return {
      subscriptionId,
      purchaseId: transaction.appAccountToken ?? null,
      customerId: null,
      status: subscriptionStatus(status, renewal),
      paidUntil:
        paidUntil === undefined || status === Status.REVOKED || isRevoked(transaction)
          ? null
          : new Date(paidUntil),
      paymentId: transaction.transactionId ?? null,
    }
  }

  stopRenewal(): Promise<void> {
    return Promise.reject(new Error('only the buyer can stop a subscription of Apple'))
  }

  endSubscription(): Promise<void> {
    return this.stopRenewal()
  }

  /** The app finishes the transaction itself, once the game has answered. */
  confirmDelivery(): Promise<void> {
    return Promise.resolve()
  }

  async readNotification({ payload }: StoreNotification): Promise<StorePurchaseRef | null> {
    let failure: unknown
    for (const { verifier } of this.environments) {
      try {
        const { data } = await verifier.verifyAndDecodeNotification(payload)
        if (data?.signedTransactionInfo === undefined) {
          return null
        }
        return toRef(await verifier.verifyAndDecodeTransaction(data.signedTransactionInfo))
      } catch (error) {
        if (isRetryable(error)) {
          throw new StoreRequestError('the certificates of apple could not be checked', 503)
        }
        failure = error
      }
    }
    throw new InvalidPaymentEventError('the notification is not signed by Apple for this app', {
      cause: failure,
    })
  }

  /**
   * By the id of any of its transactions. An Apple account has one subscription of a kind, which keeps
   * its first transaction id for good, also when it starts again after its end.
   */
  private findSubscription(transactionId: string): Promise<Subscription | null> {
    return this.findFirst(async ({ api, verifier, isTest }) => {
      const { data = [] } = await api.getAllSubscriptionStatuses(transactionId)
      const found: Subscription[] = []
      for (const last of data.flatMap((group) => group.lastTransactions ?? [])) {
        if (last.signedTransactionInfo !== undefined && last.signedRenewalInfo !== undefined) {
          const transaction = await verifier.verifyAndDecodeTransaction(last.signedTransactionInfo)
          const renewal = await verifier.verifyAndDecodeRenewalInfo(last.signedRenewalInfo)
          if (transaction.inAppOwnershipType !== InAppOwnershipType.FAMILY_SHARED) {
            found.push({ isTest, status: last.status, transaction, renewal })
          }
        }
      }
      found.sort((a, b) => (b.transaction.expiresDate ?? 0) - (a.transaction.expiresDate ?? 0))
      return (
        found.find(({ transaction }) => transaction.originalTransactionId === transactionId) ??
        found[0] ??
        null
      )
    })
  }

  /**
   * A failure among the real purchases still lets the test ones be asked: Apple may refuse every real
   * request for an app that is not in the App Store yet, while its reviewers buy.
   */
  private async findFirst<T>(
    read: (environment: AppleEnvironment) => Promise<T | null>,
  ): Promise<T | null> {
    let failure: APIException | undefined
    for (const environment of this.environments) {
      try {
        const found = await read(environment)
        if (found !== null) {
          return found
        }
      } catch (error) {
        if (!(error instanceof APIException)) {
          throw error
        }
        if (!UNKNOWN_TRANSACTION_ERRORS.includes(error.apiError)) {
          failure ??= error
        }
      }
    }
    if (failure !== undefined) {
      throw new StoreRequestError('apple refused the request', failure.httpStatusCode, {
        cause: failure,
      })
    }
    return null
  }
}

function toRef(transaction: JWSTransactionDecodedPayload): StorePurchaseRef | null {
  const { type, transactionId, originalTransactionId, inAppOwnershipType } = transaction
  if (inAppOwnershipType === InAppOwnershipType.FAMILY_SHARED) {
    return null
  }
  if (type === Type.AUTO_RENEWABLE_SUBSCRIPTION && originalTransactionId !== undefined) {
    return { billing: 'monthly', transactionId: originalTransactionId }
  }
  return type === Type.CONSUMABLE && transactionId !== undefined
    ? { billing: 'once', transactionId }
    : null
}

function toPurchase(
  transaction: JWSTransactionDecodedPayload,
  status: StorePurchase['status'],
  isTest: boolean,
): StorePurchase | null {
  const ref = toRef(transaction)
  return ref === null || transaction.productId === undefined
    ? null
    : {
        ...ref,
        storeProductId: transaction.productId,
        status,
        orderToken: transaction.appAccountToken ?? null,
        previousTransactionId: null,
        isTest,
      }
}

function isRevoked({ revocationDate }: JWSTransactionDecodedPayload): boolean {
  return revocationDate !== undefined
}

function subscriptionStatus(
  status: Subscription['status'],
  { autoRenewStatus }: JWSRenewalInfoDecodedPayload,
): SubscriptionState['status'] {
  switch (status) {
    case Status.ACTIVE:
      return autoRenewStatus === AutoRenewStatus.OFF ? 'cancelled' : 'active'
    case Status.BILLING_GRACE_PERIOD:
      return 'active'
    case Status.BILLING_RETRY:
      return 'past_due'
    default:
      return 'ended'
  }
}

function isRetryable(error: unknown): boolean {
  return (
    error instanceof VerificationException &&
    error.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE
  )
}

/** `null` without the settings: nothing is sold through Apple, and no notification is accepted. */
export function createAppleStore(
  env: Pick<
    Env,
    'APPLE_BUNDLE_ID' | 'APPLE_APP_ID' | 'APPLE_ISSUER_ID' | 'APPLE_KEY_ID' | 'APPLE_PRIVATE_KEY'
  >,
): AppleStore | null {
  const {
    APPLE_BUNDLE_ID: bundleId,
    APPLE_APP_ID: appId,
    APPLE_ISSUER_ID: issuerId,
    APPLE_KEY_ID: keyId,
    APPLE_PRIVATE_KEY: privateKey,
  } = env
  if (!bundleId || !appId || !issuerId || !keyId || !privateKey) {
    return null
  }
  const roots = [Buffer.from(APPLE_ROOT_CA_G3, 'base64')]
  return new AppleStore(
    [Environment.PRODUCTION, Environment.SANDBOX].map((environment) => ({
      isTest: environment === Environment.SANDBOX,
      api: new AppStoreServerAPIClient(privateKey, keyId, issuerId, bundleId, environment),
      verifier: new SignedDataVerifier(roots, true, environment, bundleId, appId),
    })),
  )
}
