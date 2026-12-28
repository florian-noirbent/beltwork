import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useOutsidePress } from '../../hooks/useOutsidePress'
import { waitingRigPlace } from './render/stationFx'
import type { StationCameraState } from './render/stationScene'

/** A finger needs this much, however small the ship is drawn. */
const MIN_TARGET_PX = 40

type WaitingRigNoteProps = {
  /** Of the rigs that are home. Nothing shows at 0. */
  count: number
  camera: StationCameraState
}

/**
 * Lies over the rig that blinks at the left berth and says why: under a mouse, with the keyboard
 * focus, or on a tap, which keeps it open for its link.
 */
export function WaitingRigNote({ count, camera }: WaitingRigNoteProps) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  useOutsidePress(containerRef, isOpen, () => setIsOpen(false))

  if (count === 0) {
    return null
  }
  const text =
    count === 1
      ? 'Mining rig waiting for assignment'
      : `${count} mining rigs waiting for assignment`
  const place = waitingRigPlace(camera)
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
      {/* Its left edge stays by the ship, since the berth is at the left of the canvas. */}
      <p
        className={`absolute bottom-full left-0 m-0 w-max rounded-lg border border-amber-300/50 bg-slate-950/95 px-2.5 py-1.5 text-xs text-amber-200 shadow-xl group-hover:visible group-has-focus-visible:visible ${isOpen ? 'visible' : 'invisible'}`}
      >
        {text}
        <Link to="/map" className="ml-2 text-sky-200 underline">
          Open the map
        </Link>
      </p>
    </div>
  )
}
