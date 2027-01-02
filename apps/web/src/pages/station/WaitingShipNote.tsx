import { plural, t } from '@lingui/core/macro'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useOutsidePress } from '../../hooks/useOutsidePress'
import { waitingShipPlace } from './render/stationFx'
import type { StationCameraState } from './render/stationScene'

/** A finger needs this much, however small the ship is drawn. */
const MIN_TARGET_PX = 40

/** Each note stays on the canvas: its edge is by the ship on the side where the berth is. */
const NOTES = {
  rig: {
    text: (count: number) =>
      t`${plural(count, { one: 'Mining rig waiting for assignment', other: '# mining rigs waiting for assignment' })}`,
    link: { to: '/map', label: t`Open the map` },
    className: 'left-0 border-amber-300/50 text-amber-200',
  },
  freighter: {
    text: (count: number) =>
      t`${plural(count, { one: 'Trade ship ready for the next market trip', other: '# trade ships ready for the next market trip' })}`,
    link: { to: '/market', label: t`Open the market` },
    className: 'right-0 border-purple-400/50 text-purple-200',
  },
} as const

type WaitingShipNoteProps = {
  ship: keyof typeof NOTES
  /** Of the ships that are home. Nothing shows at 0. */
  count: number
  camera: StationCameraState
}

/**
 * Lies over the ship that glows at its berth and says why: under a mouse, with the keyboard
 * focus, or on a tap, which keeps it open for its link.
 */
export function WaitingShipNote({ ship, count, camera }: WaitingShipNoteProps) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  useOutsidePress(containerRef, isOpen, () => setIsOpen(false))

  if (count === 0) {
    return null
  }
  const { text: textFor, link, className } = NOTES[ship]
  const text = textFor(count)
  const place = waitingShipPlace(ship, camera)
  const size = Math.max(MIN_TARGET_PX, place.width)
  return (
    <div
      ref={containerRef}
      className="group absolute z-10"
      style={{ left: place.x - size / 2, top: place.y - size / 2, width: size, height: size }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setIsOpen(false)
        }
      }}
    >
      <button
        type="button"
        aria-label={text}
        aria-expanded={isOpen}
        onClick={() => setIsOpen((wasOpen) => !wasOpen)}
        className="absolute inset-0 cursor-pointer rounded-full"
      />
      <p
        className={`absolute bottom-full m-0 w-max rounded-lg border bg-slate-950/95 px-2.5 py-1.5 text-xs shadow-xl group-hover:visible group-has-focus-visible:visible ${className} ${isOpen ? 'visible' : 'invisible'}`}
      >
        {text}
        <Link to={link.to} className="ml-2 text-sky-200 underline">
          {link.label}
        </Link>
      </p>
    </div>
  )
}
