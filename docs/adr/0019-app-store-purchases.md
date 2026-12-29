# ADR-0019: Purchases through the stores of Apple and Google

- **Status:** Accepted
- **Date:** 2026-12-29
- **Roadmap decision:** none
- **Supersedes:** none
- **Superseded by:** none

## Context

Apps for iPhone and Android are planned. Both stores ask that digital goods sold in an app are bought
through their own billing, so Stripe (ADR-0016) stays on the web. The same two products, the starter
pack and VIP, must be sold in three places, belong to the player wherever they play, and not be paid
twice by accident.

## Decision

### 1. The API talks to both stores itself

`AppStoreProvider` (`apps/api/src/application/ports/app-stores.ts`) is the port, with one
implementation per store. No service stands in between.

### 2. The app and the notifications only name a transaction

The app reports what it bought, and each store sends notifications of payments, renewals and refunds.
Neither is believed: the API reads the state of the named transaction from the store and applies
that. So a late, repeated or forged message gives nothing that the store does not confirm. A purchase
is delivered in one transaction under the station lock, once, like a payment of Stripe.

### 3. An order first

Before it opens the store's payment sheet, the app orders the product. The API checks the rules (a
saved account, the offer still running, not bought yet, no VIP elsewhere), stores a row of
`purchases` and answers its id. The app hands that id to the store with the purchase, and the store
returns it with every answer. It ties the purchase to the player and tells the store nothing about
them. A purchase that names no order is not delivered.

### 4. One product, one open purchase

A player has at most one unfinished purchase of a product over all three places. Opening it elsewhere
replaces an unpaid order and closes Stripe's form; a payment already under way blocks the others. VIP
bought anywhere counts everywhere, and cannot be bought again elsewhere while it runs or its store
still tries to charge a renewal.

A player who gets around this, by paying an old order late for instance, is handled by what the store
allows:

- Google gives back a purchase that is not acknowledged within three days, so the API leaves a second
  starter pack unacknowledged, and anything paid for a deleted account.
- Apple gives a server no way to refund, so a second starter pack is delivered.
- Of two VIP subscriptions, the renewal of the older is stopped at Stripe and Google. Apple's can be
  stopped only by the player, so next to it the other one stops, whichever is older.

### 5. The starter pack is a consumable

It is still sold once per player: the server refuses the second order. A non-consumable would tie it
to the Apple or Google account, so a second player on the same phone could not buy it, and a restore
would hand it to another player.

### 6. The store's rules for money

The app shows the price that the store tells it, in the player's currency. The store takes the
payment, the taxes, the receipt and the refund requests. So no box for the immediate delivery and no
email from the game: these belong to the sale through Stripe (ADR-0016, section 8). A refund by the
store ends VIP; a refunded pack is not taken back and cannot be bought again, as on the web.

VIP bought in an app is cancelled in the store's own settings, where the buyer expects it. The game's
cancel button answers `vip_managed_by_store`.

### 7. A deleted account

Google's subscription is cancelled with the account. Apple's cannot be, so the app must tell the
player to cancel it in the App Store before they delete. A subscription that outlives its account may
be restored by the next account that reports it.

### 8. The app decides nothing

The app opens the payment sheet through the plugin `@capgo/native-purchases`, whose own confirmations
are turned off. It submits every purchase of the phone's store account when the game starts, when the
store tells of one, and when the player presses "Restore purchases". It finishes a transaction of
Apple only after the API has dealt with it, so one that got lost on the way is submitted again.
Nothing is sold while the store does not tell its price.

### 9. Off by default

`APPLE_STORE_ENABLED` and `GOOGLE_PLAY_ENABLED` are separate from `SHOP_ENABLED`. While one is off,
its notifications are still applied as long as its keys are set. Purchases made with test money are
not delivered in production unless `STORE_TEST_PURCHASES` is on, which Apple's review needs: its
reviewers buy with test money from the production server.

## Consequences

- A change of a price must be made in Stripe and in both stores. `price_cents` is the web's.
- The stores' settings cannot be created from the repository. `docs/deployment.md` lists them.
- The older subscription of a player who bought VIP twice at Apple first goes on charging until they
  stop it.
- The API depends on Apple's own server library, which checks Apple's signatures and certificates.
  Google's API is called directly.

## Alternatives considered

- **A service such as RevenueCat.** It hides both stores behind one API, and takes a share of the
  revenue above a free tier. The rules that are hard here (once per player, together with Stripe, under
  the station lock) would still be ours, and each purchase would depend on one more company.
- **Trusting the signed receipt that the app sends.** It saves a call to the store, but says nothing
  of a later refund, and Google's cannot tell whether a purchase is still pending.
- **Stripe in the apps.** Allowed in some countries only, under conditions that change, and still with
  fees to the stores.
