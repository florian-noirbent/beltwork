import { Link } from 'react-router-dom'
import { getIconPath } from '../features/station/iconPaths'
import { BeltShowcase } from './landing/BeltShowcase'
import { LandingHero } from './landing/LandingHero'
import { ProductionChain } from './landing/ProductionChain'
import { Screenshots } from './landing/Screenshots'
import { StartNowButton } from './landing/StartNowButton'
import { useStartNow } from './landing/useStartNow'
import { stationSecondaryButtonClassName } from '../components/styles'

const SOURCE_CODE_URL = 'https://github.com/florian-noirbent/beltwork'

const contentClassName = 'mx-auto max-w-[88rem] px-5 md:px-10'
const titleClassName =
  'm-0 text-3xl leading-[1.1] font-semibold text-balance text-slate-50 md:text-[2.75rem]'
const textClassName = 'mt-4 mb-0 max-w-xl text-lg leading-relaxed text-pretty text-slate-300'

const visits = [
  {
    title: 'Over breakfast',
    visit: 'You send the rigs out and start a batch in the refinery.',
    meanwhile: 'The rigs mine and fly home. The refinery works through the ore.',
  },
  {
    title: 'At lunch',
    visit: 'You load a freighter with metal plates and send it to the Mars hub.',
    meanwhile: 'The freighter reaches the hub, and the credits land in your wallet.',
  },
  {
    title: 'In the evening',
    visit: 'You read what happened while you were away and order an upgrade.',
    meanwhile: 'The station builds through the night.',
  },
] as const

type LandingPageProps = {
  /** Rejects when no guest could be created. */
  onStartNow: () => Promise<void>
}

/** What a visitor without a session sees at `/`. */
export function LandingPage({ onStartNow }: LandingPageProps) {
  const startNow = useStartNow(onStartNow)

  return (
    <div className="overflow-x-clip bg-ink-void text-slate-100">
      <header className="absolute inset-x-0 top-0 z-10">
        <div className="mx-auto flex max-w-[88rem] items-center justify-between gap-4 px-5 py-5 md:px-10">
          <span className="font-display text-xl font-semibold tracking-[0.18em] text-slate-50 uppercase">
            Beltwork
          </span>
          <Link
            to="/login"
            className={`${stationSecondaryButtonClassName} inline-flex min-h-11 items-center px-5`}
          >
            Log in
          </Link>
        </div>
      </header>

      <main>
        <LandingHero startNow={startNow} />

        <section
          aria-labelledby="landing-chain"
          className="bg-gradient-to-b from-ink-base to-ink-void py-20 md:py-28"
        >
          <div
            className={`${contentClassName} grid items-center gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]`}
          >
            <div>
              <h2 id="landing-chain" className={titleClassName}>
                Turn raw ore into goods worth shipping
              </h2>
              <p className={textClassName}>
                Each asteroid has its own mix of water, metals, conductors and carbon. Your refinery
                makes components from it, and your assembler builds the two advanced goods.
              </p>
              <p className={textClassName}>
                Then you choose: spend them on your own station, sell them at a hub, or deliver them
                to a contract.
              </p>
            </div>
            <ProductionChain />
          </div>
        </section>

        <section aria-labelledby="landing-belt" className="bg-ink-void pt-20 md:pt-28">
          <div className={`${contentClassName} grid gap-x-12 lg:grid-cols-2 lg:items-end`}>
            <h2 id="landing-belt" className={titleClassName}>
              Every station shares one belt
            </h2>
            <p className={`${textClassName} lg:mt-0`}>
              Everyone mines the same asteroids and trades at the same two hubs. A big sale lowers
              the price for the next freighter, so it pays to watch the market.
            </p>
          </div>
          <BeltShowcase />
        </section>

        <section
          aria-labelledby="landing-cycler"
          className="relative overflow-hidden bg-gradient-to-br from-amber-900 to-amber-950 py-20 md:py-28"
        >
          <div className={`${contentClassName} grid items-center gap-8 lg:grid-cols-2`}>
            <img
              src={getIconPath('cycler', 'aldrin_cycler')}
              alt="The Aldrin Cycler, a long cargo ship with a rotating ring"
              loading="lazy"
              className="-my-16 block w-full max-w-2xl justify-self-center lg:-my-40 lg:w-[125%] lg:max-w-none lg:justify-self-end"
            />
            <div>
              <h2 id="landing-cycler" className={titleClassName}>
                Meet the Aldrin Cycler on its way
              </h2>
              <p className={`${textClassName} text-amber-100`}>
                Once a week a giant ship crosses the belt on a new path and collects goods for Mars
                and the Moon. All stations deliver to the same contracts, and each contract has a
                leaderboard.
              </p>
              <p className={`${textClassName} text-amber-100`}>
                Contracts open to you once your Trade Dock has grown.
              </p>
            </div>
          </div>
        </section>

        <section aria-labelledby="landing-screenshots" className="bg-ink-base py-20 md:py-28">
          <div className={contentClassName}>
            <h2 id="landing-screenshots" className={titleClassName}>
              See the game in play
            </h2>
            <Screenshots />
          </div>
        </section>

        <section aria-labelledby="landing-day" className="py-20 md:py-28">
          <div className={contentClassName}>
            <h2 id="landing-day" className={titleClassName}>
              Visit for ten minutes, then get on with your day
            </h2>
            <p className={textClassName}>
              Everything takes real time and carries on without you. There is no combat, and nothing
              you own is ever destroyed.
            </p>
            <ol className="m-0 mt-12 grid list-none gap-10 p-0 md:grid-cols-3 md:gap-8">
              {visits.map((visit) => (
                <li key={visit.title} className="border-t-2 border-signal pt-5">
                  <h3 className="m-0 text-xl font-medium text-slate-50">{visit.title}</h3>
                  <p className="mt-2 mb-0 text-base leading-relaxed text-slate-200">
                    {visit.visit}
                  </p>
                  <p className="mt-4 mb-0 text-base leading-relaxed text-slate-300">
                    <span className="text-amber-300">Meanwhile: </span>
                    {visit.meanwhile}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="landing-start" className="bw-bg-login bg-cover bg-center">
          <div className={`${contentClassName} py-24 md:py-36`}>
            <h2 id="landing-start" className={titleClassName}>
              Your first rig is ready to launch
            </h2>
            <div className="mt-8">
              <StartNowButton startNow={startNow} />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-300/14">
        <div
          className={`${contentClassName} flex flex-wrap items-center justify-between gap-x-8 gap-y-2 py-6 text-sm text-slate-300`}
        >
          <span>Beltwork, a portfolio project</span>
          <nav aria-label="Footer" className="flex gap-6">
            <Link to="/login" className="inline-flex min-h-11 items-center hover:text-slate-50">
              Log in
            </Link>
            <a
              href={SOURCE_CODE_URL}
              className="inline-flex min-h-11 items-center hover:text-slate-50"
            >
              Source code
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}
