import { Link } from 'react-router-dom'
import { PublisherValue } from '../../components/site/PublisherDetails'
import { SitePage, SiteSection } from '../../components/site/SitePage'
import { CONTACT_PATH, LEGAL_NOTICE_PATH } from '../../features/site/sitePaths'
import { LEGAL_UPDATED_ON } from './legalDates'

const uses = [
  {
    data: 'Station, trades, journal and the days you played',
    why: 'To run the game and size its weekly contracts',
    basis: 'Our contract with you',
    kept: 'As long as your account. Journal entries for 90 days, except the few that complete an objective.',
  },
  {
    data: 'Email, password (as a hash only) or Google or Apple account number and email',
    why: 'To let you sign in and reset your password',
    basis: 'Our contract with you',
    kept: 'As long as your account',
  },
  {
    data: 'Commander name, portrait, rank, and when you were last online',
    why: 'To show you to other players on the map, the leaderboards and in the chat',
    basis: 'Our contract with you',
    kept: 'As long as your account',
  },
  {
    data: 'Statistics of play: when and how long you play, on which kind of device, your progress and your trades',
    why: 'To see where players get stuck and to balance the game',
    basis: 'Our interest in a better game',
    kept: 'Under a random number. When you delete your account, or leave as a guest, we cut the link to you and keep the figures.',
  },
  {
    data: 'World chat messages and chat bans',
    why: 'To run the chat and keep it civil',
    basis: 'Our contract with you, and our interest in a safe chat',
    kept: 'Messages for 30 days. Technical records of the AI models that read them for up to 30 days.',
  },
  {
    data: 'Reports of chat messages: the message, its author, who reported it and why. The players you blocked.',
    why: 'To act on abuse in the chat, and to hide the players you do not want to read',
    basis: 'Our interest in a safe chat, and our legal duties',
    kept: 'Reports for a year, or as long as they keep someone from chatting. Blocks as long as your account.',
  },
  {
    data: 'Purchases: what, when, how much and the payment number. We never see your card.',
    why: 'To deliver, confirm by email, refund and keep accounts',
    basis: 'Our contract with you, and our legal duties',
    kept: '10 years, also after you delete your account, and then without your name',
  },
  {
    data: 'What you write to us through the forms, with your email',
    why: 'To answer you and handle withdrawals',
    basis: 'Our interest in answering you, and our legal duties',
    kept: 'Up to 3 years after our last exchange',
  },
  {
    data: 'IP address and requests, in the logs of the server',
    why: 'To keep the game secure, limit abuse and find errors',
    basis: 'Our interest in a safe and working game',
    kept: 'Until newer entries replace them, usually within weeks',
  },
]

export function PrivacyPage() {
  return (
    <SitePage
      title="Privacy policy"
      updatedOn={LEGAL_UPDATED_ON}
      intro="We keep what the game needs to run. There are no ads and no trackers. We make our own statistics of play, share them with nobody, and don't sell your data."
    >
      <SiteSection title="Who is responsible">
        <p>
          <PublisherValue field="name" />, whose details are in the{' '}
          <Link to={LEGAL_NOTICE_PATH}>legal notice</Link>. For anything about your data, use the{' '}
          <Link to={`${CONTACT_PATH}?topic=privacy`}>contact page</Link>.
        </p>
      </SiteSection>

      <SiteSection title="What we keep, and why" id="data">
        <dl>
          {uses.map(({ data, why, basis, kept }) => (
            <div key={data} className="border-t border-slate-300/14 py-4">
              <dt>{data}</dt>
              <dd>
                {why}.
                <br />
                Legal basis: {basis.charAt(0).toLowerCase() + basis.slice(1)}.
                <br />
                Kept: {kept.charAt(0).toLowerCase() + kept.slice(1).replace(/\.$/, '')}.
              </dd>
            </div>
          ))}
        </dl>
        <p>
          As a guest you give us no name and no email. An email is only needed to keep your station,
          to buy something or to write to us.
        </p>
      </SiteSection>

      <SiteSection title="Who else receives data" id="recipients">
        <ul>
          <li>
            <strong>Our host</strong> stores the game's database and its backups.
          </li>
          <li>
            <strong>Google Drive</strong> stores a second copy of the backups, for about 30 days, in
            a private folder that only we can open.
          </li>
          <li>
            <strong>Runware</strong> runs the AI models that read the world chat. One checks every
            message before it is posted. Others may read the chat, with the names in it, for
            features of the game. They don't get your email.
          </li>
          <li>
            <strong>Stripe and Link</strong> handle payments, and are responsible for the data you
            type into the payment form. We send them the product and a purchase number, not who you
            are in the game.
          </li>
          <li>
            <strong>Apple and Google</strong> handle payments in our phone apps, and are responsible
            for the data you give them for it. We send them the product and a purchase number, not
            who you are in the game.
          </li>
          <li>
            <strong>Google</strong>, on the login and account pages, which load its sign-in button,
            and when you sign in with it.
          </li>
          <li>
            <strong>Apple</strong>, when you sign in with it in the iPhone app.
          </li>
          <li>
            <strong>Our email provider</strong> carries password resets, the messages of our forms
            and the reports of chat messages.
          </li>
        </ul>
        <p>
          Some of them may process data outside the European Union, mainly in the United States.
          They then rely on an adequacy decision of the European Commission, such as the EU-US Data
          Privacy Framework, or on its standard contractual clauses. Ask us for a copy.
        </p>
      </SiteSection>

      <SiteSection title="Automated decisions">
        <p>
          The automated chat check can refuse a message and stop you from posting for a while. You
          can always ask a person to look at it again, through the{' '}
          <Link to={`${CONTACT_PATH}?topic=report`}>contact page</Link>.
        </p>
      </SiteSection>

      <SiteSection title="Cookies" id="cookies">
        <p>
          We set one cookie. It keeps you signed in, for up to 30 days after your last visit, and
          the game cannot work without it. Your browser also remembers small settings, such as your
          price tolerance in the market and whether the music is on. Google's sign-in button and
          Stripe's payment form may set cookies of their own to work and to stop fraud. Nothing
          follows you to other sites for ads, so there is no cookie banner.
        </p>
      </SiteSection>

      <SiteSection title="Your rights" id="rights">
        <p>
          You can ask us for a copy of your data, have it corrected, deleted or moved elsewhere, and
          limit or object to how we use it.{' '}
          <Link to={`${CONTACT_PATH}?topic=privacy`}>Write to us</Link> and we answer within a
          month.
        </p>
        <p>
          You can delete your account yourself on the account page. Your station, your email and
          your chat messages go at once. Technical records and backups follow as newer ones replace
          them, the record of a purchase stays for the accounts, without your name, and the
          statistics stay without a link to you.
        </p>
        <p>
          You can also complain to the data protection authority of your country. In France it is
          the <a href="https://www.cnil.fr/en">CNIL</a>.
        </p>
      </SiteSection>

      <SiteSection title="Children">
        <p>If you are under 15, ask a parent before you give us an email or use the chat.</p>
      </SiteSection>

      <SiteSection title="Changes">
        <p>
          When this policy changes in a way that matters to you, we say so in the game. The date at
          the top is that of the last change.
        </p>
      </SiteSection>
    </SitePage>
  )
}
