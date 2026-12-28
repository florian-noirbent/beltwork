import { useMemo, useState } from 'react'
import { CatalogIcon } from '../../components/catalog/CatalogIcon'
import { getIconPath } from '../../features/station/iconPaths'
import { goodsNeededFor, productionChain, type ChainGood } from './productionChain'

/** The lines are drawn in a box of this size, stretched over the columns. */
const VIEW_WIDTH = 300
const VIEW_HEIGHT = 400

const lastStep = productionChain[productionChain.length - 1]

type ChainNode = { good: ChainGood; stepIndex: number; x: number; y: number }

const nodes: readonly ChainNode[] = productionChain.flatMap((step, stepIndex) =>
  step.goods.map((good, index) => ({
    good,
    stepIndex,
    x: ((stepIndex + 0.5) / productionChain.length) * VIEW_WIDTH,
    y: ((index + 0.5) / step.goods.length) * VIEW_HEIGHT,
  })),
)

const links = nodes.flatMap((to) =>
  to.good.inputs.flatMap((inputId) => {
    const from = nodes.find((node) => node.good.id === inputId)
    if (!from) {
      return []
    }
    const middleX = (from.x + to.x) / 2
    return [
      {
        from: inputId,
        to: to.good.id,
        path: `M${from.x} ${from.y} C${middleX} ${from.y} ${middleX} ${to.y} ${to.x} ${to.y}`,
      },
    ]
  }),
)

/** From ore to advanced goods. Selecting an advanced good lights up what it is made from. */
export function ProductionChain() {
  const [selectedId, setSelectedId] = useState(lastStep.goods[0].id)
  const needed = useMemo(() => goodsNeededFor(selectedId), [selectedId])

  return (
    <div>
      <div aria-hidden="true" className="grid grid-cols-3 text-center">
        {productionChain.map((step) => (
          <p key={step.title} className="m-0 font-display text-lg font-medium text-slate-100">
            {step.title}
          </p>
        ))}
      </div>
      <div className="relative mt-2 h-[30rem] sm:h-[34rem]">
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full"
        >
          {links.map((link) => {
            const isLit = needed.has(link.from) && needed.has(link.to)
            return (
              <path
                key={`${link.from}-${link.to}`}
                d={link.path}
                fill="none"
                vectorEffect="non-scaling-stroke"
                className={`transition-colors duration-300 ${isLit ? 'stroke-signal' : 'stroke-slate-700'}`}
                strokeWidth={isLit ? 2.5 : 1.5}
              />
            )
          })}
        </svg>
        <div className="absolute inset-0 grid grid-cols-3">
          {productionChain.map((step) => (
            <ul
              key={step.title}
              aria-label={step.title}
              className="m-0 grid list-none auto-rows-fr p-0"
            >
              {step.goods.map((good) => (
                <li key={good.id} className="grid place-items-center">
                  {step === lastStep ? (
                    <button
                      type="button"
                      aria-pressed={good.id === selectedId}
                      onClick={() => setSelectedId(good.id)}
                      className="group cursor-pointer rounded-xl"
                    >
                      <GoodTile good={good} isLit={needed.has(good.id)} isLarge />
                    </button>
                  ) : (
                    <GoodTile good={good} isLit={needed.has(good.id)} />
                  )}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </div>
  )
}

type GoodTileProps = { good: ChainGood; isLit: boolean; isLarge?: boolean }

/** The name hangs below the tile, so that the lines meet the middle of the tile. */
function GoodTile({ good, isLit, isLarge = false }: GoodTileProps) {
  return (
    <span className="relative block">
      <CatalogIcon
        src={getIconPath('resource', good.icon)}
        family="resource"
        alt=""
        className={`bw-icon-tile block transition duration-300 ${isLarge ? 'size-20 group-hover:brightness-110 sm:size-28' : 'size-14 sm:size-18'} ${isLit ? '' : 'brightness-50 saturate-50'} ${isLarge && isLit ? 'ring-2 ring-signal' : ''}`}
      />
      <span
        className={`absolute top-full left-1/2 mt-1.5 w-28 -translate-x-1/2 text-center text-sm leading-tight ${isLit ? 'text-slate-100' : 'text-slate-300'}`}
      >
        {good.name}
      </span>
    </span>
  )
}
