import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { PublisherValue } from '../../components/site/PublisherDetails'
import { SitePage, SiteSection } from '../../components/site/SitePage'
import { CONTACT_PATH, LEGAL_NOTICE_PATH } from '../../features/site/sitePaths'
import { LEGAL_UPDATED_ON } from './legalDates'

const uses = [
  {
    data: t`Station, trades, journal and the days you played`,
    why: t`To run the game and size its weekly contracts`,
    basis: t`Our contract with you`,
    kept: t`As long as your account. Journal entries for 90 days, except the few that complete an objective.`,
  },
  {
    data: t`Email, password (as a hash only) or Google or Apple account number and email`,
    why: t`To let you sign in and reset your password`,
    basis: t`Our contract with you`,
    kept: t`As long as your account`,
  },
  {
    data: t`Commander name, portrait, rank, and when you were last online`,
    why: t`To show you to other players on the map, the leaderboards and in the chat`,
    basis: t`Our contract with you`,
    kept: t`As long as your account`,
  },
  {
    data: t`Statistics of play: when and how long you play, on which kind of device, your progress and your trades`,
    why: t`To see where players get stuck and to balance the game`,
    basis: t`Our interest in a better game`,
    kept: t`Under a random number. When you delete your account, or leave as a guest, we cut the link to you and keep the figures.`,
  },
  {
    data: t`World chat messages and chat bans`,
    why: t`To run the chat and keep it civil`,
    basis: t`Our contract with you, and our interest in a safe chat`,
    kept: t`Messages for 30 days. Technical records of the AI models that read them for up to 30 days.`,
  },
  {
    data: t`Reports of chat messages: the message, its author, who reported it and why. The players you blocked.`,
    why: t`To act on abuse in the chat, and to hide the players you do not want to read`,
    basis: t`Our interest in a safe chat, and our legal duties`,
    kept: t`Reports for a year, or as long as they keep someone from chatting. Blocks as long as your account.`,
  },
  {
    data: t`Purchases: what, when, how much and the payment number. We never see your card.`,
    why: t`To deliver, confirm by email, refund and keep accounts`,
    basis: t`Our contract with you, and our legal duties`,
    kept: t`10 years, also after you delete your account, and then without your name`,
  },
  {
    data: t`What you write to us through the forms, with your email`,
    why: t`To answer you and handle withdrawals`,
    basis: t`Our interest in answering you, and our legal duties`,
    kept: t`Up to 3 years after our last exchange`,
  },
  {
    data: t`IP address and requests, in the logs of the server`,
    why: t`To keep the game secure, limit abuse and find errors`,
    basis: t`Our interest in a safe and working game`,
    kept: t`Until newer entries replace them, usually within weeks`,
  },
]

/** For a text that follows a label. */
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

export function PrivacyPage() {
  return (
    <SitePage
      title={t`Privacy policy`}
      updatedOn={LEGAL_UPDATED_ON}
      intro={t`We keep what the game needs to run. There are no ads and no trackers. We make our own statistics of play, share them with nobody, and don't sell your data.`}
    >
      <SiteSection title={t`Who is responsible`}>
        <p>
          <Trans>
            <PublisherValue field="name" />, whose details are in the{' '}
            <Link to={LEGAL_NOTICE_PATH}>legal notice</Link>. For anything about your data, use the{' '}
            <Link to={`${CONTACT_PATH}?topic=privacy`}>contact page</Link>.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`What we keep, and why`} id="data">
        <dl>
          {uses.map(({ data, why, basis, kept }) => (
            <div key={data} className="border-t border-slate-300/14 py-4">
              <dt>{data}</dt>
              <dd>
                <Trans>
                  {why}.
                  <br />
                  Legal basis: {lowerFirst(basis)}.
                  <br />
                  Kept: {lowerFirst(kept).replace(/\.$/, '')}.
                </Trans>
              </dd>
            </div>
          ))}
        </dl>
        <p>
          <Trans>
            As a guest you give us no name and no email. An email is only needed to keep your
            station, to buy something or to write to us.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Who else receives data`} id="recipients">
        <ul>
          <li>
            <Trans>
              <strong>Our host</strong> stores the game's database and its backups.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Google Drive</strong> stores a second copy of the backups, for about 30 days,
              in a private folder that only we can open.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Runware</strong> runs the AI models that read the world chat. One checks every
              message before it is posted. Others may read the chat, with the names in it, for
              features of the game. They don't get your email.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Stripe and Link</strong> handle payments, and are responsible for the data you
              type into the payment form. We send them the product and a purchase number, not who
              you are in the game.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Apple and Google</strong> handle payments in our phone apps, and are
              responsible for the data you give them for it. We send them the product and a purchase
              number, not who you are in the game.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Google and Apple</strong>, on the pages where you can sign in with them, which
              load their sign-in, and when you sign in with them.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Our email provider</strong> carries password resets, the messages of our forms
              and the reports of chat messages.
            </Trans>
          </li>
        </ul>
        <p>
          <Trans>
            Some of them may process data outside the European Union, mainly in the United States.
            They then rely on an adequacy decision of the European Commission, such as the EU-US
            Data Privacy Framework, or on its standard contractual clauses. Ask us for a copy.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Automated decisions`}>
        <p>
          <Trans>
            The automated chat check can refuse a message and stop you from posting for a while. You
            can always ask a person to look at it again, through the{' '}
            <Link to={`${CONTACT_PATH}?topic=report`}>contact page</Link>.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Cookies`} id="cookies">
        <p>
          <Trans>
            We set one cookie. It keeps you signed in, for up to 30 days after your last visit, and
            the game cannot work without it. Your browser also remembers small settings, such as
            your language, your price tolerance in the market and whether the music is on. Google's
            sign-in button and Stripe's payment form may set cookies of their own to work and to
            stop fraud. Nothing follows you to other sites for ads, so there is no cookie banner.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Your rights`} id="rights">
        <p>
          <Trans>
            You can ask us for a copy of your data, have it corrected, deleted or moved elsewhere,
            and limit or object to how we use it.{' '}
            <Link to={`${CONTACT_PATH}?topic=privacy`}>Write to us</Link> and we answer within a
            month.
          </Trans>
        </p>
        <p>
          <Trans>
            You can delete your account yourself on the account page. Your station, your email and
            your chat messages go at once. Technical records and backups follow as newer ones
            replace them, the record of a purchase stays for the accounts, without your name, and
            the statistics stay without a link to you.
          </Trans>
        </p>
        <p>
          <Trans>
            You can also complain to the data protection authority of your country. In France it is
            the <a href="https://www.cnil.fr/en">CNIL</a>.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Children`}>
        <p>
          <Trans>
            If you are under 15, ask a parent before you give us an email or use the chat.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Changes`}>
        <p>
          <Trans>
            When this policy changes in a way that matters to you, we say so in the game. The date
            at the top is that of the last change.
          </Trans>
        </p>
      </SiteSection>
    </SitePage>
  )
}
