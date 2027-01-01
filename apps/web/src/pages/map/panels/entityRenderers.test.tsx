import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { entityRenderers } from './entityRenderers'

describe('entityRenderers', () => {
  it('returns station label and coordinates', () => {
    const station = {
      id: 'station-1',
      name: 'Commander Base',
      x: 140,
      y: -25,
      course: null,
      arrivesAtMs: null,
      tier: 1,
      helpRequest: null,
    }

    expect(entityRenderers.station.getLabel(station)).toBe('Commander Base')
    expect(entityRenderers.station.getCoordinates(station)).toEqual({ x: 140, y: -25 })
  })

  it('returns unknown label for unscanned asteroid via renderer', () => {
    const asteroid = {
      id: 'ast-1',
      x: 30,
      y: 40,
      drift: { x: 0, y: 0 },
      isScanned: false,
      inScanRange: true,
    }

    expect(entityRenderers.asteroid.getLabel(asteroid)).toBe('Unknown Asteroid')
    expect(entityRenderers.asteroid.getCoordinates(asteroid)).toEqual({ x: 30, y: 40 })
  })

  it('renders tooltip markup for scanned asteroid', () => {
    const result = render(
      <div>
        {entityRenderers.asteroid.renderTooltip({
          id: 'ast-2',
          x: 1,
          y: 2,
          isScanned: true,
          drift: { x: 0, y: 0 },
          inScanRange: true,
          name: 'Icy Rare Body',
        })}
      </div>,
    )

    expect(result.getByText('Icy Rare Body')).toBeInTheDocument()
    expect(result.getByText('X: 1 | Y: 2')).toBeInTheDocument()
    expect(result.getByText('Within scan range')).toBeInTheDocument()
  })

  it('says in the tooltip when an asteroid is beyond the scan range', () => {
    const result = render(
      <div>
        {entityRenderers.asteroid.renderTooltip({
          id: 'ast-3',
          x: 9000,
          y: 9000,
          isScanned: false,
          drift: { x: 0, y: 0 },
          inScanRange: false,
        })}
      </div>,
    )

    expect(result.getByText('Beyond scan range')).toBeInTheDocument()
  })

  it('provides draw and hit configuration for each entity renderer', () => {
    const station = entityRenderers.station
    const asteroid = entityRenderers.asteroid

    expect(
      station.getIconPath({
        id: 's-1',
        name: 'Base',
        x: 0,
        y: 0,
        course: null,
        arrivesAtMs: null,
        tier: 1,
        helpRequest: null,
      }),
    ).toContain('stations')
    expect(
      station.getIconSize(
        {
          id: 's-1',
          name: 'Base',
          x: 0,
          y: 0,
          course: null,
          arrivesAtMs: null,
          tier: 1,
          helpRequest: null,
        },
        1,
      ),
    ).toBeGreaterThan(0)
    expect(
      station.getSelectionStyle({
        id: 's-1',
        name: 'Base',
        x: 0,
        y: 0,
        course: null,
        arrivesAtMs: null,
        tier: 1,
        helpRequest: null,
      }).radiusScale,
    ).toBeGreaterThan(0)
    expect(
      station.getHitRadius(
        {
          id: 's-1',
          name: 'Base',
          x: 0,
          y: 0,
          course: null,
          arrivesAtMs: null,
          tier: 1,
          helpRequest: null,
        },
        1,
      ),
    ).toBeGreaterThan(0)

    expect(
      asteroid.getIconPath({
        id: 'a-1',
        x: 0,
        y: 0,
        isScanned: false,
        inScanRange: true,
        drift: { x: 0, y: 0 },
      }),
    ).toContain('asteroids')
    expect(
      asteroid.getIconSize(
        {
          id: 'a-1',
          x: 0,
          y: 0,
          isScanned: false,
          inScanRange: true,
          drift: { x: 0, y: 0 },
        },
        1,
      ),
    ).toBeGreaterThan(0)
    expect(
      asteroid.getSelectionStyle({
        id: 'a-1',
        x: 0,
        y: 0,
        isScanned: false,
        inScanRange: true,
        drift: { x: 0, y: 0 },
      }).radiusScale,
    ).toBeGreaterThan(0)
    expect(
      asteroid.getHitRadius(
        { id: 'a-1', x: 0, y: 0, isScanned: false, inScanRange: true, drift: { x: 0, y: 0 } },
        1,
      ),
    ).toBeGreaterThan(0)
  })

  it('shrinks an asteroid when zoomed out and keeps it as easy to hit', () => {
    const { asteroid } = entityRenderers
    const rock = {
      id: 'a-1',
      x: 0,
      y: 0,
      isScanned: false,
      inScanRange: true,
      drift: { x: 0, y: 0 },
    }

    expect(asteroid.getIconSize(rock, 4)).toBe(36)
    expect(asteroid.getIconSize(rock, 1)).toBe(36)
    expect(asteroid.getIconSize(rock, 0.125)).toBeCloseTo(18)
    expect(asteroid.getHitRadius(rock, 0.125) * 0.125).toBe(18)
  })

  it('shrinks a station of every tier when zoomed out and keeps it as easy to hit', () => {
    const { station } = entityRenderers
    const base = {
      id: 's-1',
      name: 'Base',
      x: 0,
      y: 0,
      course: null,
      arrivesAtMs: null,
      helpRequest: null,
    }

    for (const [tier, fullSize] of [
      [1, 36],
      [4, 48],
    ] as const) {
      const data = { ...base, tier }
      expect(station.getIconSize(data, 4)).toBe(fullSize)
      expect(station.getIconSize(data, 1)).toBe(fullSize)
      expect(station.getIconSize(data, 0.125)).toBeCloseTo(fullSize / 2)
      expect(station.getHitRadius(data, 0.125) * 0.125).toBe(fullSize / 2)
    }
  })

  it('keeps a hub and the cycler at their full size at every zoom', () => {
    const { hub, cycler } = entityRenderers
    const mars = { id: 'ares_depot', name: 'Ares', operator: 'mars' as const, x: 0, y: 0 }

    expect(hub.getIconSize(mars, 0.1)).toBe(hub.getIconSize(mars, 1))
    const collector = { id: 'cycler-1' } as Parameters<typeof cycler.getIconSize>[0]
    expect(cycler.getIconSize(collector, 0.1)).toBe(cycler.getIconSize(collector, 1))
  })

  it('draws a hub with the icon and the fallback colour of its operator', () => {
    const hub = entityRenderers.hub
    const mars = {
      id: 'ares_depot',
      name: 'Ares Freight Depot',
      operator: 'mars' as const,
      x: 8,
      y: 9,
    }
    const moon = { ...mars, id: 'tranquility_relay', operator: 'moon' as const }

    expect(hub.getLabel(mars)).toBe('Ares Freight Depot')
    expect(hub.getCoordinates(mars)).toEqual({ x: 8, y: 9 })
    expect(hub.getIconPath(mars)).toBe('/img/icons/hubs/hub_mars.webp')
    expect(hub.getIconPath(moon)).toBe('/img/icons/hubs/hub_moon.webp')
    expect(hub.getFallbackColor(mars)).not.toBe(hub.getFallbackColor(moon))
    // A hub is drawn larger than a station, and its hit radius follows its icon on screen.
    expect(hub.getIconSize(mars, 1)).toBeGreaterThan(
      entityRenderers.station.getIconSize(
        { ...mars, course: null, arrivesAtMs: null, tier: 1, helpRequest: null },
        1,
      ),
    )
    expect(hub.getHitRadius(mars, 2)).toBe(hub.getIconSize(mars, 1) / 2 / 2)

    const result = render(<div>{hub.renderTooltip(mars)}</div>)
    expect(result.getByText('Ares Freight Depot')).toBeInTheDocument()
    expect(result.getByText('Trading hub run by Mars')).toBeInTheDocument()
    expect(result.getByText('X: 8 | Y: 9')).toBeInTheDocument()
  })
})
