type GuideSpotProps = {
  /** The centre, in pixels of the canvas under it. */
  x: number
  y: number
  width: number
  height: number
}

/** A place on a canvas that the next goal asks to press. The press goes through to the canvas. */
export function GuideSpot({ x, y, width, height }: GuideSpotProps) {
  return (
    <div
      aria-hidden="true"
      data-guide="spot"
      className="pointer-events-none absolute z-[5] rounded-[50%]"
      style={{ left: x - width / 2, top: y - height / 2, width, height }}
    />
  )
}
