import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { PublisherDetails, PublisherValue } from '../../components/site/PublisherDetails'
import { SitePage, SiteSection } from '../../components/site/SitePage'
import { CONTACT_PATH, LEGAL_NOTICE_PATH, PRIVACY_PATH } from '../../features/site/sitePaths'
import { useSite } from '../../features/site/useSite'
import { isNativeApp } from '../../native/nativeApp'
import { ConformityNotice } from './ConformityNotice'
import { LEGAL_UPDATED_ON } from './legalDates'

/** The buyer's customer terms of Link, the reseller of Stripe Managed Payments (ADR-0016). */
const LINK_TERMS_URL = 'https://link.com/terms'
const LINK_REFUNDS_URL = 'https://support.link.com/questions/sold-through-link-refunds'

export function SalesTermsPage() {
  const { site } = useSite()
  const hasMediator = site !== null && site.publisher.mediator !== null

  return (
    <SitePage
      title={t`Terms of sale`}
      updatedOn={LEGAL_UPDATED_ON}
      intro={t`What you can buy in Beltwork, how you pay, and when you get your money back.`}
    >
      <SiteSection title={t`In short`}>
        <ul>
          <li>
            <Trans>The game is free. The store is optional.</Trans>
          </li>
          <li>
            <Trans>
              A purchase is not refunded once it is delivered, unless it doesn't work or you didn't
              authorise it. The sections on refunds and withdrawal have the details.
            </Trans>
          </li>
          <li>
            <Trans>VIP renews every month until you cancel. You can cancel at any time.</Trans>
          </li>
        </ul>
      </SiteSection>

      <SiteSection title={t`Who sells`}>
        <PublisherDetails
          rows={[
            { label: t`Seller`, field: 'name' },
            { label: t`Address`, field: 'address' },
            { label: t`Email`, field: 'email' },
            { label: t`Phone`, field: 'phone' },
            { label: t`Company number`, field: 'registration' },
          ]}
        />
        {isNativeApp() ? null : (
          <p>
            <Trans>
              The payment is handled by Link, a company of the Stripe group, as the reseller. The
              payment form says "Sold through Link", Link sends you the receipt, and the charge on
              your statement starts with LINK.COM. <a href={LINK_TERMS_URL}>Link's terms</a> apply
              to the payment.
            </Trans>
          </p>
        )}
      </SiteSection>

      <SiteSection title={t`If you buy in our phone app`} id="phone-apps">
        <p>
          <Trans>
            In the app for iPhone or Android, Apple or Google takes the payment, and their terms
            apply to it. For what you buy there, this section replaces what the rest of this page
            says about price, payment, emails, cancelling, refunds and how to withdraw.
          </Trans>
        </p>
        <ul>
          <li>
            <Trans>
              The app shows the price in your currency, and Apple or Google sends you the receipt.
            </Trans>
          </li>
          <li>
            <Trans>
              VIP renews every month until you cancel it in the subscription settings of the App
              Store or Google Play. Deleting the app does not cancel it. If you delete your account,
              VIP bought in Google Play ends, but you must cancel VIP bought in the App Store
              yourself.
            </Trans>
          </li>
          <li>
            <Trans>
              To withdraw or to get a refund, ask Apple or Google, who took the payment. They decide
              by their own rules, and the rights that the law gives you stay the same.
            </Trans>
          </li>
          <li>
            <Trans>What you bought belongs to your player, in the apps and on the web.</Trans>
          </li>
        </ul>
      </SiteSection>

      <SiteSection title={t`What we sell`}>
        <h3>
          <Trans>Starter pack</Trans>
        </h3>
        <p>
          <Trans>
            One payment for credits and resources, added to your station. You can buy it once,
            during the time shown with the offer. The store lists exactly what is in it before you
            pay.
          </Trans>
        </p>
        <h3>
          <Trans>VIP</Trans>
        </h3>
        <p>
          <Trans>
            A subscription that lets you queue buildings and mining trips, and makes construction
            and ships faster while it runs. The store lists what it gives before you pay.
          </Trans>
        </p>
        <p>
          <Trans>
            Both work only in Beltwork, in a current web browser or our phone app with an internet
            connection, and need a saved account.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Price and payment`}>
        <p>
          <Trans>
            The store shows the full price in US dollars, taxes included. Your bank may add a fee if
            your card uses another currency. If you are under 18, ask a parent before you buy.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Delivery`}>
        <p>
          <Trans>
            Before you pay, you ask us to deliver right away. We confirm the purchase, and what you
            agreed to, by email. Your purchase reaches your station within a few minutes. If it
            doesn't, <Link to={`${CONTACT_PATH}?topic=purchase`}>tell us</Link>, and we deliver it
            or refund you.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`How VIP renews, and how to cancel`} id="cancel">
        <p>
          <Trans>
            VIP has no minimum time. It is paid for one month at a time, and renews at the same
            price until you cancel. To cancel, open the store in the game, press "Cancel renewal"
            and confirm. You keep VIP until the end of the month you paid for, and you are not
            charged again. The store then shows the date it ends.
          </Trans>
        </p>
        <p>
          <Trans>
            If the price goes up, we tell you at least 30 days before, and you can cancel before it
            applies. If you delete your account, VIP bought on the web ends at once.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Refunds`} id="refunds">
        <p>
          <Trans>
            We don't refund a purchase that was delivered because you changed your mind or didn't
            use it. We do refund you when:
          </Trans>
        </p>
        <ul>
          <li>
            <Trans>your purchase didn't arrive, and we can't deliver it;</Trans>
          </li>
          <li>
            <Trans>it doesn't work as described, as the guarantee below explains;</Trans>
          </li>
          <li>
            <Trans>you were charged twice, or someone paid without your permission;</Trans>
          </li>
          <li>
            <Trans>you withdraw in time, as the next section explains.</Trans>
          </li>
        </ul>
        <p>
          <Trans>
            <Link to={`${CONTACT_PATH}?topic=purchase`}>Write to us</Link> with the number of your
            receipt.
          </Trans>
          {isNativeApp() ? null : (
            <>
              {' '}
              <Trans>
                You can also ask Link, which has{' '}
                <a href={LINK_REFUNDS_URL}>refund rules of its own</a>. Its terms give consumers in
                the EU and the UK 14 days to cancel an order with Link, and nothing here takes that
                away.
              </Trans>
            </>
          )}
        </p>
      </SiteSection>

      <SiteSection title={t`Your right to withdraw`} id="withdrawal">
        <p>
          <Trans>
            The law of some countries, such as those of the EU and the UK, gives consumers 14 days
            to withdraw from an online purchase without a reason.
          </Trans>
        </p>
        <ul>
          <li>
            <Trans>
              <strong>Starter pack:</strong> it is digital content that we deliver at once. Before
              you pay, you ask for that and agree that you then lose this right. Until the pack is
              delivered, you can still withdraw.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>VIP:</strong> you can withdraw within 14 days of the day you subscribed.
              Because you asked us to start right away, you pay for the days until you withdraw, as
              a share of the month's price. We refund the rest, and VIP ends.
            </Trans>
          </li>
        </ul>
        <p>
          <Trans>
            Tell us in any clear way, for example through the{' '}
            <Link to={`${CONTACT_PATH}?topic=purchase`}>contact page</Link> or by email with the
            form below. We confirm by email that we got your message, and refund you within 14 days
            of it, to the payment method you used and at no cost to you.
          </Trans>
        </p>
        <h3>
          <Trans>Model withdrawal form</Trans>
        </h3>
        <p>
          <Trans>You can copy this text. You don't have to use it.</Trans>
        </p>
        <blockquote className="my-4 border-l-2 border-slate-400/40 pl-5 text-slate-300">
          <p>
            <Trans>
              To <PublisherValue field="name" />, <PublisherValue field="address" />,{' '}
              <PublisherValue field="email" />:
            </Trans>
          </p>
          <p>
            <Trans>
              I hereby give notice that I withdraw from my contract for the following purchase:
              (starter pack or VIP subscription)
            </Trans>
          </p>
          <p>
            <Trans>Ordered on: (date)</Trans>
          </p>
          <p>
            <Trans>Name:</Trans>
          </p>
          <p>
            <Trans>Address:</Trans>
          </p>
          <p>
            <Trans>Date:</Trans>
          </p>
        </blockquote>
      </SiteSection>

      <SiteSection title={t`Legal guarantee`} id="guarantee">
        <p>
          <Trans>
            What you buy must work as described. If it doesn't, you can ask us to fix it for free,
            and if we can't, to lower the price or refund you. For the starter pack this lasts two
            years from delivery, and for VIP as long as the subscription runs. French law asks us to
            show its exact words:
          </Trans>
        </p>
        <ConformityNotice />
      </SiteSection>

      <SiteSection title={t`If we disagree`}>
        <p>
          <Trans>
            <Link to={`${CONTACT_PATH}?topic=purchase`}>Write to us</Link> first, so that we can
            sort it out.
          </Trans>
          {hasMediator ? (
            <>
              {' '}
              <Trans>
                If we can't, consumers can ask our mediator for help, for free:{' '}
                <PublisherValue field="mediator" />.
              </Trans>
            </>
          ) : null}
        </p>
        <p>
          <Trans>
            French law applies. If you live elsewhere, you also keep the protection that the law of
            your country gives consumers, and you can go to its courts.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`More`}>
        <p>
          <Trans>
            The <Link to={PRIVACY_PATH}>privacy policy</Link> says what we keep about a purchase,
            and the <Link to={LEGAL_NOTICE_PATH}>legal notice</Link> who we are.
          </Trans>
        </p>
      </SiteSection>
    </SitePage>
  )
}
