import { getImagePath } from '../../features/assets/imagePath'

type Screenshot = { name: string; alt: string; caption: string; className: string }

/**
 * To replace a screenshot, replace its PNG under `public/assets/landing` and check the text here.
 * The frame keeps its shape: it shows the image from the top and cuts what is longer.
 */
const stationScreenshot: Screenshot = {
  name: 'landing/station',
  alt: 'The station page: the menu and the first objectives on the left, the station in the middle, and the panel of the storage on the right.',
  caption: 'A young station with its storage open. The list on the left guides the first session.',
  className: 'aspect-[3024/1474]',
}

const phoneScreenshots: readonly Screenshot[] = [
  {
    name: 'landing/map-phone',
    alt: 'The map on a phone: rigs fly to asteroids around the station, and freighters to a hub and to the Aldrin Cycler.',
    caption: 'Rigs and freighters under way on the map',
    className: 'aspect-[1290/2796]',
  },
  {
    name: 'landing/market-phone',
    alt: 'The market on a phone: a list of goods with their prices, and a candle chart of the price of Rig Kits over seven days.',
    caption: 'A week of prices on the market',
    className: 'aspect-[1290/2796]',
  },
]

export function Screenshots() {
  return (
    <div className="mt-12 grid gap-12 md:gap-16">
      <ScreenshotFigure screenshot={stationScreenshot} />
      <div className="grid items-center gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <h3 className="m-0 text-2xl font-medium text-slate-50">Take it with you</h3>
          <p className="mt-3 mb-0 max-w-md text-lg leading-relaxed text-pretty text-slate-300">
            The whole game also fits on a phone, in the browser and with nothing to install. Check
            the map or the market wherever you are.
          </p>
        </div>
        <div className="mx-auto grid w-full max-w-2xl grid-cols-2 gap-4 sm:gap-10">
          {phoneScreenshots.map((screenshot) => (
            <ScreenshotFigure key={screenshot.name} screenshot={screenshot} />
          ))}
        </div>
      </div>
    </div>
  )
}

function ScreenshotFigure({ screenshot }: { screenshot: Screenshot }) {
  const { name, alt, caption, className } = screenshot
  return (
    <figure className="m-0">
      <img
        src={getImagePath(name)}
        alt={alt}
        loading="lazy"
        className={`block w-full rounded-xl border border-slate-300/20 object-cover object-top sm:rounded-2xl ${className}`}
      />
      <figcaption className="mt-3 text-sm text-slate-300">{caption}</figcaption>
    </figure>
  )
}
