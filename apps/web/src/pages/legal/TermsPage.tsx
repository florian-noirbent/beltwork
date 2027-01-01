import { Link } from 'react-router-dom'
import { PublisherValue } from '../../components/site/PublisherDetails'
import { SitePage, SiteSection } from '../../components/site/SitePage'
import {
  LEGAL_NOTICE_PATH,
  PRIVACY_PATH,
  REPORT_PATH,
  SALES_TERMS_PATH,
} from '../../features/site/sitePaths'
import { linkableAccountsText } from '../../features/auth/signInText'
import { LEGAL_UPDATED_ON } from './legalDates'

export function TermsPage() {
  return (
    <SitePage
      title="Terms of use"
      updatedOn={LEGAL_UPDATED_ON}
      intro="The rules for playing Beltwork. You accept them when you start a station."
    >
      <SiteSection title="Who we are">
        <p>
          Beltwork is published by <PublisherValue field="name" />. The full details are in the{' '}
          <Link to={LEGAL_NOTICE_PATH}>legal notice</Link>. Purchases follow the{' '}
          <Link to={SALES_TERMS_PATH}>terms of sale</Link> as well.
        </p>
      </SiteSection>

      <SiteSection title="Your account">
        <ul>
          <li>Playing is free. You can start as a guest, without an email.</li>
          <li>
            A guest's station belongs to the browser that started it. If you log out, clear your
            cookies or stay away for 30 days, it is lost. Add an email and a password, or link
            {linkableAccountsText()}, to keep it.
          </li>
          <li>Keep your password to yourself, and tell us if someone else uses your account.</li>
          <li>If you are under 15, ask a parent before you create an account or use the chat.</li>
          <li>
            You can delete your account at any time on the account page. This cannot be undone.
          </li>
        </ul>
      </SiteSection>

      <SiteSection title="Fair play">
        <p>Please don't:</p>
        <ul>
          <li>use scripts or other programs to play for you;</li>
          <li>run several accounts to gain an advantage;</li>
          <li>exploit a bug instead of telling us about it;</li>
          <li>attack or overload the servers, or try to reach the data of others;</li>
          <li>sell accounts, credits or goods for real money;</li>
          <li>choose a name that insults, or that passes you off as someone else.</li>
        </ul>
      </SiteSection>

      <SiteSection title="World chat" id="chat">
        <p>
          The chat is shared by everyone. Don't post insults, hate, threats, harassment, sexual
          content, spam, personal details of others, or anything illegal.
        </p>
        <p>
          An automated check reads each message before it is posted. When it refuses a message, the
          chat tells you, and you cannot post for a minute. Each further refusal doubles that time,
          up to one day. A week without one starts the count again.
        </p>
        <p>
          If a message that got through breaks these rules, report it with the dots next to it. A
          person reads each report, and may remove messages and stop their author from posting, for
          some days or for good. You can also block a player, so that you no longer see their
          messages.
        </p>
        <p>
          The check and our decisions can be wrong. If you think they were, or to report something
          outside the chat, <Link to={REPORT_PATH}>write to us</Link>. A person reads it, decides,
          and answers with the reason.
        </p>
      </SiteSection>

      <SiteSection title="When rules are broken">
        <p>
          We may remove a message, change a name, or suspend or close an account. We choose what
          fits how serious it is, we tell you why when we can reach you, and you can{' '}
          <Link to={REPORT_PATH}>contest it</Link>. This takes away none of your rights on a
          purchase.
        </p>
      </SiteSection>

      <SiteSection title="Credits, goods and stations">
        <p>
          They exist only inside the game. You may use them while you play. They have no value in
          real money, and cannot be exchanged for it or moved to another account.
        </p>
      </SiteSection>

      <SiteSection title="Changes and interruptions">
        <p>
          Beltwork keeps growing, so buildings, prices and rules of the game change. We may
          interrupt it for maintenance. If we ever close it, we announce it in the game at least 30
          days before, and VIP time that you paid for and could no longer use is refunded.
        </p>
        <p>
          When these terms change in a way that matters to you, we say so in the game before the
          change applies. If you don't agree, you can delete your account.
        </p>
      </SiteSection>

      <SiteSection title="Our responsibility">
        <p>
          We take care of the game and of your station, but we cannot promise that it is always
          available or free of bugs. We answer for the harm we cause by our fault, as the law says.
          Nothing here limits the rights that the law gives you as a consumer.
        </p>
      </SiteSection>

      <SiteSection title="Content">
        <p>
          The art, texts and name of Beltwork belong to the publisher. What you write stays yours,
          and you allow us to show it in the game for as long as the game keeps it. The{' '}
          <Link to={PRIVACY_PATH}>privacy policy</Link> says how long that is.
        </p>
      </SiteSection>

      <SiteSection title="Law">
        <p>
          French law applies. If you live elsewhere, you also keep the protection that the law of
          your country gives consumers, and you can go to its courts.
        </p>
      </SiteSection>
    </SitePage>
  )
}
