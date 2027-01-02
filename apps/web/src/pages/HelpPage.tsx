import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Link } from 'react-router-dom'
import { SitePage, SiteSection } from '../components/site/SitePage'
import {
  CONTACT_PATH,
  FORGOT_PASSWORD_PATH,
  SALES_TERMS_PATH,
  TERMS_PATH,
} from '../features/site/sitePaths'
import { linkableAccountsText } from '../features/auth/signInText'

const topics = [
  { id: 'start', title: t`Your first hour` },
  { id: 'station', title: t`Running your station` },
  { id: 'trade', title: t`Trading and contracts` },
  { id: 'problems', title: t`When something stops` },
  { id: 'account', title: t`Your account` },
  { id: 'store', title: t`Store and payments` },
  { id: 'chat', title: t`World chat` },
]

export function HelpPage() {
  return (
    <SitePage title={t`Help`} intro={t`How to play, and what to do when something doesn't work.`}>
      <nav aria-label={t`Help topics`}>
        <ul className="m-0 mb-10 flex list-none flex-wrap gap-2 p-0">
          {topics.map(({ id, title }) => (
            <li key={id}>
              <a
                href={`#${id}`}
                className="inline-flex min-h-11 items-center rounded-lg border border-slate-300/20 px-4 text-slate-200 transition-colors hover:border-sky-300/50 hover:text-slate-50"
              >
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <SiteSection id="start" title={t`Your first hour`}>
        <p>
          <Trans>The list "First session" in the station menu guides you. In short:</Trans>
        </p>
        <ol>
          <li>
            <Trans>
              Open the map, pick an asteroid inside your scanner's range, scan it, and send a mining
              rig.
            </Trans>
          </li>
          <li>
            <Trans>While it flies, build life support, then radiators.</Trans>
          </li>
          <li>
            <Trans>When the rig is home, build a refinery and refine metal plates.</Trans>
          </li>
          <li>
            <Trans>Upgrade a building, then build a Trade Dock.</Trans>
          </li>
          <li>
            <Trans>Sell what you can spare at a hub. These are your first credits.</Trans>
          </li>
        </ol>
        <p>
          <Trans>
            Everything takes real time and goes on while the page is closed. When you come back, the
            game sums up what happened.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection id="station" title={t`Running your station`}>
        <h3>
          <Trans>What do the buildings do?</Trans>
        </h3>
        <ul>
          <li>
            <Trans>
              <strong>Fusion Reactor:</strong> makes power, and burns water for it.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Storage:</strong> sets how much your station can hold.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Life Support:</strong> no factory can grow above its level.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Scanner:</strong> a higher level reaches asteroids further away.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Mining Docks:</strong> more rigs, which mine faster and carry more.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Radiators:</strong> carry away heat, so that your factories keep their speed.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Refinery and Assembler:</strong> turn raw resources into components, and
              components into advanced goods.
            </Trans>
          </li>
          <li>
            <Trans>
              <strong>Trade Dock:</strong> sends freighters, and lowers the commission on your
              sales.
            </Trans>
          </li>
        </ul>
        <h3>
          <Trans>What are credits for?</Trans>
        </h3>
        <p>
          <Trans>
            For buying goods at the hubs. Buildings and upgrades never cost credits, only resources.
          </Trans>
        </p>
        <h3>
          <Trans>Can I lose my station?</Trans>
        </h3>
        <p>
          <Trans>
            Nothing you own is ever destroyed, and nobody can attack you. After a month without a
            visit your station leaves the map. It comes back with you, as close as possible to its
            old place. Guests should read <a href="#account">Your account</a>.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection id="trade" title={t`Trading and contracts`}>
        <h3>
          <Trans>How are prices set?</Trans>
        </h3>
        <p>
          <Trans>
            By the stock of each hub. Every sale lowers the price of that good and every purchase
            raises it, for everyone. The price is fixed when your freighter leaves. If it moved too
            far while you were deciding, the game asks you first.
          </Trans>
        </p>
        <h3>
          <Trans>When do I get paid?</Trans>
        </h3>
        <p>
          <Trans>
            When the freighter reaches the hub. Until then the credits show as "in transit".
          </Trans>
        </p>
        <h3>
          <Trans>How do contracts work?</Trans>
        </h3>
        <p>
          <Trans>
            Once a week the Aldrin Cycler crosses the belt and collects goods, for Mars one week and
            the Moon the next. All stations deliver to the same contract. You are paid for what you
            bring and earn reputation, which counts on the leaderboard, with a bonus for the top
            players at the end of the week. Contracts open to you once your Trade Dock has grown:
            after your first session, the list "Unlock contracts" in the station menu shows the way.
          </Trans>
        </p>
        <h3>
          <Trans>How do help crates work?</Trans>
        </h3>
        <p>
          <Trans>
            When the control tower of your station glows green, tap it and pick one of three crates.
            Other players of your rank or a higher one then see your station glow on the map, and
            anyone can send you the whole crate for free. You can do this twice a day, and a request
            that nobody answers ends after 12 hours. Send a crate yourself and you earn belt
            reputation, which counts on the leaderboard.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection id="problems" title={t`When something stops`}>
        <h3>
          <Trans>I can't send a rig</Trans>
        </h3>
        <p>
          <Trans>
            The asteroid's panel says why. Your storage may be full, your reactor too small, all
            your rigs out, or the asteroid not scanned yet.
          </Trans>
        </p>
        <h3>
          <Trans>My storage is full</Trans>
        </h3>
        <p>
          <Trans>
            Upgrade it, use up goods in a factory, sell them, or discard some in the storage panel.
            A rig that is already out still brings its whole cargo home.
          </Trans>
        </p>
        <h3>
          <Trans>My factories are slow</Trans>
        </h3>
        <p>
          <Trans>
            They slow down without enough power or cooling, or when water runs out. Look at power
            and heat at the top of the screen, then upgrade the reactor or the radiators, or fetch
            water.
          </Trans>
        </p>
        <h3>
          <Trans>The page looks wrong or won't load</Trans>
        </h3>
        <p>
          <Trans>
            Reload it first. If that doesn't help, update your browser, then{' '}
            <Link to={`${CONTACT_PATH}?topic=bug`}>tell us</Link> what you did and what you saw.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection id="account" title={t`Your account`}>
        <h3>
          <Trans>I play as a guest. Is my station safe?</Trans>
        </h3>
        <p>
          <Trans>
            Only in this browser. It is lost when you log out or clear your cookies, and 30 days
            after your last visit. Press your commander's card in the station menu and add an email
            and a password, or link {linkableAccountsText()}, to keep it.
          </Trans>
        </p>
        <h3>
          <Trans>I forgot my password</Trans>
        </h3>
        <p>
          <Trans>
            <Link to={FORGOT_PASSWORD_PATH}>Ask for a link</Link> to set a new one. It works for one
            hour. If no email comes, look in your spam folder, and check that you use the address of
            your account.
          </Trans>
        </p>
        <h3>
          <Trans>Can I change my name or delete my account?</Trans>
        </h3>
        <p>
          <Trans>
            Both are on the account page, behind your commander's card. A deletion is final.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection id="store" title={t`Store and payments`}>
        <h3>
          <Trans>Do I have to pay?</Trans>
        </h3>
        <p>
          <Trans>
            No. No building, good or contract asks for a payment. The store saves you time.
          </Trans>
        </p>
        <h3>
          <Trans>What is the daily gift?</Trans>
        </h3>
        <p>
          <Trans>
            Once you have built a refinery, the store has a free gift for you every day: some
            credits or a raw material. A new one is ready for everyone at the same time. Gifts do
            not add up, so open yours before the next one comes.
          </Trans>
        </p>
        <h3>
          <Trans>I paid, but nothing arrived</Trans>
        </h3>
        <p>
          <Trans>
            It can take a few minutes. After that,{' '}
            <Link to={`${CONTACT_PATH}?topic=purchase`}>write to us</Link> with the number of your
            receipt.
          </Trans>
        </p>
        <h3>
          <Trans>How do I cancel VIP?</Trans>
        </h3>
        <p>
          <Trans>
            Open the store in the game and press "Cancel renewal". You keep VIP until the end of the
            month you paid for. If you bought it in our phone app, cancel it in the subscription
            settings of the App Store or Google Play.
          </Trans>
        </p>
        <h3>
          <Trans>I bought something in the phone app. Do I have it on the web?</Trans>
        </h3>
        <p>
          <Trans>
            Yes, it belongs to your player. If it is missing, open the store in the app with the
            same player and press "Restore purchases".
          </Trans>
        </p>
        <h3>
          <Trans>Can I get a refund?</Trans>
        </h3>
        <p>
          <Trans>
            Not once your purchase is delivered, unless something went wrong with it: then{' '}
            <Link to={`${CONTACT_PATH}?topic=purchase`}>write to us</Link>. Buyers of VIP in the EU
            and the UK can also withdraw within 14 days by writing to us. For a purchase in our
            phone app, ask Apple or Google. The{' '}
            <Link to={`${SALES_TERMS_PATH}#refunds`}>terms of sale</Link> have the details.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection id="chat" title={t`World chat`}>
        <h3>
          <Trans>Why was my message refused?</Trans>
        </h3>
        <p>
          <Trans>
            An automated check reads every message and refuses what breaks the{' '}
            <Link to={`${TERMS_PATH}#chat`}>chat rules</Link>. You then can't post for a short time,
            which grows if it happens again. If the check got it wrong,{' '}
            <Link to={`${CONTACT_PATH}?topic=report`}>tell us</Link>.
          </Trans>
        </p>
        <h3>
          <Trans>How do I report someone?</Trans>
        </h3>
        <p>
          <Trans>
            Press the dots next to their message, then "Report message", and pick a reason. We read
            every report, and can remove messages and stop a player from chatting. For anything
            else, <Link to={`${CONTACT_PATH}?topic=report`}>write to us</Link>.
          </Trans>
        </p>
        <h3>
          <Trans>How do I block someone?</Trans>
        </h3>
        <p>
          <Trans>
            Press the dots next to one of their messages, then "Block player". You no longer see
            what they write, and they are not told. The account page lists the players you blocked
            and lets you unblock them.
          </Trans>
        </p>
      </SiteSection>

      <SiteSection title={t`Still stuck?`}>
        <p>
          <Trans>
            <Link to={CONTACT_PATH}>Contact us</Link>. A person reads every message.
          </Trans>
        </p>
      </SiteSection>
    </SitePage>
  )
}
