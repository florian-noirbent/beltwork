import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvasContextDouble } from '../test/fixtures/canvasContext'
import { MapAmbientCanvas } from './map/MapAmbientCanvas'
import { StationFxLayer } from './station/StationLayers'

const size = { width: 100, height: 100 }

const layers: Array<[string, (offsetX: number) => ReactElement]> = [
  [
    'the ships and lamps of the station',
    (offsetX) => (
      <StationFxLayer
        {...size}
        frame={{
          camera: { scale: 1, offsetX, offsetY: 0 },
          entities: [],
          moments: [],
          isHelpReady: false,
          hoveredSlotIndex: null,
          selectedSlotIndex: null,
        }}
        traffic={{ miningOperations: [], miningRigCapacity: 0, trips: [], freighterCapacity: 0 }}
      />
    ),
  ],
  [
    'the ambient layer of the map',
    (offsetX) => (
      <MapAmbientCanvas
        frame={{
          ...size,
          camera: { scale: 1, offsetX, offsetY: 0 },
          scanArea: null,
          focus: [],
        }}
      />
    ),
  ],
]

describe('layers over or under a scene with a camera', () => {
  const { context, spies } = createCanvasContextDouble()

  beforeEach(() => {
    // No frame ever runs, so only a draw outside the animation loop shows.
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    const gradient = { addColorStop: () => {} }
    Object.assign(context, { createRadialGradient: () => gradient, setTransform: () => {} })
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => context)
  })

  it.each(layers)('draws %s with a camera move, without waiting for a frame', (_name, layer) => {
    const { rerender } = render(layer(0))
    spies.arc.mockClear()
    rerender(layer(0))
    expect(spies.arc).not.toHaveBeenCalled()

    rerender(layer(5))
    expect(spies.arc).toHaveBeenCalled()
  })
})
