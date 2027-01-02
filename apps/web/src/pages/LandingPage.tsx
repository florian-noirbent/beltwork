import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { SiteFooter } from '../components/site/SiteFooter'
import { SiteHeader } from '../components/site/SiteHeader'
import { siteContentClassName } from '../components/site/siteStyles'
import { getIconPath } from '../features/station/iconPaths'
import { BeltShowcase } from './landing/BeltShowcase'
import { LANDING_TITLE } from './landing/landingTitle'
import { LandingHero } from './landing/LandingHero'
import { ProductionChain } from './landing/ProductionChain'
import { Screenshots } from './landing/Screenshots'
import { StartNowButton } from './landing/StartNowButton'
import { useStartNow } from './landing/useStartNow'
import { useFullDocumentTitle } from '../hooks/useDocumentTitle'
import { useScrollToStart } from '../hooks/useScrollToStart'

const titleClassName =
  'm-0 text-3xl leading-[1.1] font-semibold text-balance text-slate-50 md:text-[2.75rem]'
const textClassName = 'mt-4 mb-0 max-w-xl text-lg leading-relaxed text-pretty text-slate-300'

const visits = [
  {
    title: t`Over breakfast`,
    visit: t`You send the rigs out and start a batch in the refinery.`,
    meanwhile: t`The rigs mine and fly home. The refinery works through the ore.`,
  },
  {
    title: t`At lunch`,
    visit: t`You load a freighter with metal plates and send it to the Mars hub.`,
    meanwhile: t`The freighter reaches the hub, and the credits land in your wallet.`,
  },
  {
    title: t`In the evening`,
    visit: t`You read what happened while you were away and order an upgrade.`,
    meanwhile: t`The station builds through the night.`,
  },
] as const

type LandingPageProps = {
  /** Rejects when no guest could be created. */
  onStartNow: () => Promise<void>
}

/** What a visitor without a session sees at `/`, and everybody at `/about`. */
export function LandingPage({ onStartNow }: LandingPageProps) {
  const startNow = useStartNow(onStartNow)
  useFullDocumentTitle(LANDING_TITLE)
  useScrollToStart()

  return (
    <div className="overflow-x-clip bg-ink-void text-slate-100">
      <div className="absolute inset-x-0 top-0 z-10">
        <SiteHeader />
      </div>

      <main>
        <LandingHero startNow={startNow} />

        <section
          aria-labelledby="landing-chain"
          className="bg-gradient-to-b from-ink-base to-ink-void py-20 md:py-28"
        >
          <div
            className={`${siteContentClassName} grid items-center gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]`}
          >
            <div>
              <h2 id="landing-chain" className={titleClassName}>
                <Trans>Turn raw ore into goods worth shipping</Trans>
              </h2>
              <p className={textClassName}>
                <Trans>
                  Each asteroid has its own mix of water, metals, conductors and carbon. Your
                  refinery makes components from it, and your assembler builds the two advanced
                  goods.
                </Trans>
              </p>
              <p className={textClassName}>
                <Trans>
                  Then you choose: spend them on your own station, sell them at a hub, or deliver
                  them to a contract.
                </Trans>
              </p>
            </div>
            <ProductionChain />
          </div>
        </section>

        <section aria-labelledby="landing-belt" className="bg-ink-void pt-20 md:pt-28">
          <div className={`${siteContentClassName} grid gap-x-12 lg:grid-cols-2 lg:items-end`}>
            <h2 id="landing-belt" className={titleClassName}>
              <Trans>Every station shares one belt</Trans>
            </h2>
            <p className={`${textClassName} lg:mt-0`}>
              <Trans>
                Everyone mines the same asteroids and trades at the same two hubs. A big sale lowers
                the price for the next freighter, so it pays to watch the market.
              </Trans>
            </p>
          </div>
          <BeltShowcase />
        </section>

        <section
          aria-labelledby="landing-cycler"
          className="relative overflow-hidden bg-gradient-to-br from-amber-900 to-amber-950 py-20 md:py-28"
        >
          <div className={`${siteContentClassName} grid items-center gap-8 lg:grid-cols-2`}>
            <img
              src={getIconPath('cycler', 'aldrin_cycler')}
              alt={t`The Aldrin Cycler, a long cargo ship with a rotating ring`}
              loading="lazy"
              className="-my-16 block w-full max-w-2xl justify-self-center lg:-my-40 lg:w-[125%] lg:max-w-none lg:justify-self-end"
            />
            <div>
              <h2 id="landing-cycler" className={titleClassName}>
                <Trans>Meet the Aldrin Cycler on its way</Trans>
              </h2>
              <p className={`${textClassName} text-amber-100`}>
                <Trans>
                  Once a week a giant ship crosses the belt on a new path and collects goods for
                  Mars and the Moon. All stations deliver to the same contracts, and each contract
                  has a leaderboard.
                </Trans>
              </p>
              <p className={`${textClassName} text-amber-100`}>
                <Trans>Contracts open to you once your Trade Dock has grown.</Trans>
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="landing-screenshots" className="bg-ink-base py-20 md:py-28">
          <div className={siteContentClassName}>
            <h2 id="landing-screenshots" className={titleClassName}>
              <Trans>See the game in play</Trans>
            </h2>
            <Screenshots />
          </div>
        </section>

        <section aria-labelledby="landing-day" className="py-20 md:py-28">
          <div className={siteContentClassName}>
            <h2 id="landing-day" className={titleClassName}>
              <Trans>Visit for ten minutes, then get on with your day</Trans>
            </h2>
            <p className={textClassName}>
              <Trans>
                Everything takes real time and carries on without you. There is no combat, and
                nothing you own is ever destroyed.
              </Trans>
            </p>
            <ol className="m-0 mt-12 grid list-none gap-10 p-0 md:grid-cols-3 md:gap-8">
              {visits.map((visit) => (
                <li key={visit.title} className="border-t-2 border-signal pt-5">
                  <h3 className="m-0 text-xl font-medium text-slate-50">{visit.title}</h3>
                  <p className="mt-2 mb-0 text-base leading-relaxed text-slate-200">
                    {visit.visit}
                  </p>
                  <p className="mt-4 mb-0 text-base leading-relaxed text-slate-300">
                    <span className="text-amber-300">
                      <Trans>Meanwhile:</Trans>{' '}
                    </span>
                    {visit.meanwhile}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="landing-start" className="bw-bg-login bg-cover bg-center">
          <div className={`${siteContentClassName} py-24 md:py-36`}>
            <h2 id="landing-start" className={titleClassName}>
              <Trans>Your first rig is ready to launch</Trans>
            </h2>
            <div className="mt-8">
              <StartNowButton startNow={startNow} />
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
