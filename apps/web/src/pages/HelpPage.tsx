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
  { id: 'start', title: 'Your first hour' },
  { id: 'station', title: 'Running your station' },
  { id: 'trade', title: 'Trading and contracts' },
  { id: 'problems', title: 'When something stops' },
  { id: 'account', title: 'Your account' },
  { id: 'store', title: 'Store and payments' },
  { id: 'chat', title: 'World chat' },
]

export function HelpPage() {
  return (
    <SitePage title="Help" intro="How to play, and what to do when something doesn't work.">
      <nav aria-label="Help topics">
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

      <SiteSection id="start" title="Your first hour">
        <p>The list "First session" in the station menu guides you. In short:</p>
        <ol>
          <li>
            Open the map, pick an asteroid inside your scanner's range, scan it, and send a mining
            rig.
          </li>
          <li>While it flies, build life support, then radiators.</li>
          <li>When the rig is home, build a refinery and refine metal plates.</li>
          <li>Upgrade a building, then build a Trade Dock.</li>
          <li>Sell what you can spare at a hub. These are your first credits.</li>
        </ol>
        <p>
          Everything takes real time and goes on while the page is closed. When you come back, the
          game sums up what happened.
        </p>
      </SiteSection>

      <SiteSection id="station" title="Running your station">
        <h3>What do the buildings do?</h3>
        <ul>
          <li>
            <strong>Fusion Reactor:</strong> makes power, and burns water for it.
          </li>
          <li>
            <strong>Storage:</strong> sets how much your station can hold.
          </li>
          <li>
            <strong>Life Support:</strong> no factory can grow above its level.
          </li>
          <li>
            <strong>Scanner:</strong> a higher level reaches asteroids further away.
          </li>
          <li>
            <strong>Mining Docks:</strong> more rigs, which mine faster and carry more.
          </li>
          <li>
            <strong>Radiators:</strong> carry away heat, so that your factories keep their speed.
          </li>
          <li>
            <strong>Refinery and Assembler:</strong> turn raw resources into components, and
            components into advanced goods.
          </li>
          <li>
            <strong>Trade Dock:</strong> sends freighters, and lowers the commission on your sales.
          </li>
        </ul>
        <h3>What are credits for?</h3>
        <p>
          For buying goods at the hubs. Buildings and upgrades never cost credits, only resources.
        </p>
        <h3>Can I lose my station?</h3>
        <p>
          Nothing you own is ever destroyed, and nobody can attack you. After a month without a
          visit your station leaves the map. It comes back with you, as close as possible to its old
          place. Guests should read <a href="#account">Your account</a>.
        </p>
      </SiteSection>

      <SiteSection id="trade" title="Trading and contracts">
        <h3>How are prices set?</h3>
        <p>
          By the stock of each hub. Every sale lowers the price of that good and every purchase
          raises it, for everyone. The price is fixed when your freighter leaves. If it moved too
          far while you were deciding, the game asks you first.
        </p>
        <h3>When do I get paid?</h3>
        <p>When the freighter reaches the hub. Until then the credits show as "in transit".</p>
        <h3>How do contracts work?</h3>
        <p>
          Once a week the Aldrin Cycler crosses the belt and collects goods, for Mars one week and
          the Moon the next. All stations deliver to the same contract. You are paid for what you
          bring and earn reputation, which counts on the leaderboard, with a bonus for the top
          players at the end of the week. Contracts open to you once your Trade Dock has grown:
          after your first session, the list "Unlock contracts" in the station menu shows the way.
        </p>
        <h3>How do help crates work?</h3>
        <p>
          When the control tower of your station glows green, tap it and pick one of three crates.
          Other players of your rank or a higher one then see your station glow on the map, and
          anyone can send you the whole crate for free. You can do this twice a day, and a request
          that nobody answers ends after 12 hours. Send a crate yourself and you earn belt
          reputation, which counts on the leaderboard.
        </p>
      </SiteSection>

      <SiteSection id="problems" title="When something stops">
        <h3>I can't send a rig</h3>
        <p>
          The asteroid's panel says why. Your storage may be full, your reactor too small, all your
          rigs out, or the asteroid not scanned yet.
        </p>
        <h3>My storage is full</h3>
        <p>
          Upgrade it, use up goods in a factory, sell them, or discard some in the storage panel. A
          rig that is already out still brings its whole cargo home.
        </p>
        <h3>My factories are slow</h3>
        <p>
          They slow down without enough power or cooling, or when water runs out. Look at power and
          heat at the top of the screen, then upgrade the reactor or the radiators, or fetch water.
        </p>
        <h3>The page looks wrong or won't load</h3>
        <p>
          Reload it first. If that doesn't help, update your browser, then{' '}
          <Link to={`${CONTACT_PATH}?topic=bug`}>tell us</Link> what you did and what you saw.
        </p>
      </SiteSection>

      <SiteSection id="account" title="Your account">
        <h3>I play as a guest. Is my station safe?</h3>
        <p>
          Only in this browser. It is lost when you log out or clear your cookies, and 30 days after
          your last visit. Press your commander's card in the station menu and add an email and a
          password, or link {linkableAccountsText()}, to keep it.
        </p>
        <h3>I forgot my password</h3>
        <p>
          <Link to={FORGOT_PASSWORD_PATH}>Ask for a link</Link> to set a new one. It works for one
          hour. If no email comes, look in your spam folder, and check that you use the address of
          your account.
        </p>
        <h3>Can I change my name or delete my account?</h3>
        <p>Both are on the account page, behind your commander's card. A deletion is final.</p>
      </SiteSection>

      <SiteSection id="store" title="Store and payments">
        <h3>Do I have to pay?</h3>
        <p>No. No building, good or contract asks for a payment. The store saves you time.</p>
        <h3>What is the daily gift?</h3>
        <p>
          Once you have built a refinery, the store has a free gift for you every day: some credits
          or a raw material. A new one is ready for everyone at the same time. Gifts do not add up,
          so open yours before the next one comes.
        </p>
        <h3>I paid, but nothing arrived</h3>
        <p>
          It can take a few minutes. After that,{' '}
          <Link to={`${CONTACT_PATH}?topic=purchase`}>write to us</Link> with the number of your
          receipt.
        </p>
        <h3>How do I cancel VIP?</h3>
        <p>
          Open the store in the game and press "Cancel renewal". You keep VIP until the end of the
          month you paid for. If you bought it in our phone app, cancel it in the subscription
          settings of the App Store or Google Play.
        </p>
        <h3>I bought something in the phone app. Do I have it on the web?</h3>
        <p>
          Yes, it belongs to your player. If it is missing, open the store in the app with the same
          player and press "Restore purchases".
        </p>
        <h3>Can I get a refund?</h3>
        <p>
          Not once your purchase is delivered, unless something went wrong with it: then{' '}
          <Link to={`${CONTACT_PATH}?topic=purchase`}>write to us</Link>. Buyers of VIP in the EU
          and the UK can also withdraw within 14 days by writing to us. For a purchase in our phone
          app, ask Apple or Google. The{' '}
          <Link to={`${SALES_TERMS_PATH}#refunds`}>terms of sale</Link> have the details.
        </p>
      </SiteSection>

      <SiteSection id="chat" title="World chat">
        <h3>Why was my message refused?</h3>
        <p>
          An automated check reads every message and refuses what breaks the{' '}
          <Link to={`${TERMS_PATH}#chat`}>chat rules</Link>. You then can't post for a short time,
          which grows if it happens again. If the check got it wrong,{' '}
          <Link to={`${CONTACT_PATH}?topic=report`}>tell us</Link>.
        </p>
        <h3>How do I report someone?</h3>
        <p>
          Press the dots next to their message, then "Report message", and pick a reason. We read
          every report, and can remove messages and stop a player from chatting. For anything else,{' '}
          <Link to={`${CONTACT_PATH}?topic=report`}>write to us</Link>.
        </p>
        <h3>How do I block someone?</h3>
        <p>
          Press the dots next to one of their messages, then "Block player". You no longer see what
          they write, and they are not told. The account page lists the players you blocked and lets
          you unblock them.
        </p>
      </SiteSection>

      <SiteSection title="Still stuck?">
        <p>
          <Link to={CONTACT_PATH}>Contact us</Link>. A person reads every message.
        </p>
      </SiteSection>
    </SitePage>
  )
}
