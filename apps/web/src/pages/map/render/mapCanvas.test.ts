import { describe, expect, it, vi } from 'vitest'
import { createCanvasContextDouble } from '../../../test/fixtures/canvasContext'
import type { MapElement } from '../../../types/app'
import { withMapEntityRenderer } from '../panels/entityRenderers'
import type { MapEntityRendererVisitor, WithMapEntityRenderer } from '../panels/types'
import {
  drawBackgroundAndWorldBorder,
  drawEntity,
  drawMiningOperationOverlays,
  findEntityHits,
  pickHit,
} from './mapCanvas'

describe('mapCanvas hit testing', () => {
  it('picks nearest hit regardless of entity order', () => {
    const entities: MapElement[] = [
      {
        type: 'asteroid',
        data: {
          id: 'a-1',
          x: 10,
          y: 10,
          isScanned: false,
          inScanRange: true,
          drift: { x: 0, y: 0 },
        },
      },
      {
        type: 'station',
        data: {
          id: 's-1',
          name: 'Base',
          x: 12,
          y: 10,
          course: null,
          arrivesAtMs: null,
          tier: 1,
          helpRequest: null,
        },
      },
    ]

    const hits = findEntityHits(11.6, 10, entities, 1, withMapEntityRenderer)

    expect(hits).toEqual([
      { type: 'station', id: 's-1' },
      { type: 'asteroid', id: 'a-1' },
    ])
    expect(pickHit(hits, null, null)).toEqual({ type: 'station', id: 's-1' })
  })

  it("takes the player's station on top of others, then the next one with each tap", () => {
    const refs = ['near', 'own', 'far'].map((id) => ({ type: 'station' as const, id }))
    const pickAfter = (selected: string | null) =>
      pickHit(refs, selected === null ? null : { type: 'station', id: selected }, 'own')?.id
    expect([null, 'own', 'near', 'far', 'elsewhere'].map(pickAfter)).toEqual([
      'own',
      'near',
      'far',
      'own',
      'own',
    ])
    expect(pickHit([], null, 'own')).toBeNull()
  })
})

describe('mapCanvas entity drawing', () => {
  const station: MapElement = {
    type: 'station',
    data: {
      id: 's-1',
      name: 'Base',
      x: 10,
      y: 20,
      course: null,
      arrivesAtMs: null,
      tier: 1,
      helpRequest: null,
    },
  }

  /** And records the selection style lookups it serves. */
  function spyOnSelectionStyle() {
    const getSelectionStyle = vi.fn()
    const withRenderer: WithMapEntityRenderer = <TResult>(
      element: MapElement,
      visit: MapEntityRendererVisitor<TResult>,
    ) =>
      withMapEntityRenderer(element, (renderer, data) =>
        visit(
          {
            ...renderer,
            getSelectionStyle: (selected) => {
              getSelectionStyle(selected)
              return renderer.getSelectionStyle(selected)
            },
          },
          data,
        ),
      )

    return { withRenderer, getSelectionStyle }
  }

  function draw(selectedRef: { type: 'station' | 'asteroid'; id: string } | null) {
    const { context, spies } = createCanvasContextDouble()
    const { withRenderer, getSelectionStyle } = spyOnSelectionStyle()

    drawEntity(
      context,
      station,
      withRenderer,
      { scale: 1, offsetX: 0, offsetY: 0 },
      new Map(),
      () => {},
      selectedRef,
    )

    return { spies, getSelectionStyle }
  }

  it('draws a selection ring for the selected entity', () => {
    const { spies, getSelectionStyle } = draw({ type: 'station', id: 's-1' })

    expect(getSelectionStyle).toHaveBeenCalledTimes(1)
    expect(spies.stroke).toHaveBeenCalledTimes(1)
  })

  it('does not resolve a selection style for entities that are not selected', () => {
    const { spies, getSelectionStyle } = draw({ type: 'asteroid', id: 's-1' })

    expect(getSelectionStyle).not.toHaveBeenCalled()
    expect(spies.stroke).not.toHaveBeenCalled()
  })
})

describe('mapCanvas border', () => {
  it('draws world border rectangle instead of axis lines', () => {
    const { context, spies } = createCanvasContextDouble()

    drawBackgroundAndWorldBorder(
      context,
      800,
      600,
      { scale: 1, offsetX: 10, offsetY: 20 },
      { minX: 0, maxX: 100, minY: 0, maxY: 50 },
    )

    expect(spies.strokeRect).toHaveBeenCalledWith(10, 20, 100, 50)
  })

  it('draws mining overlays for flying and mining operations', () => {
    const { context, spies } = createCanvasContextDouble()

    drawMiningOperationOverlays(
      context,
      { scale: 1, offsetX: 0, offsetY: 0 },
      {
        playerStation: { id: 'station-1', x: 10, y: 10 },
        targetByOperationId: new Map([
          ['op-1', { x: 20, y: 20 }],
          ['op-2', { x: 30, y: 30 }],
        ]),
        nowMs: Date.parse('2026-03-11T18:00:05.000Z'),
        operations: [
          {
            id: 'op-1',
            asteroidId: 'ast-1',
            status: 'flying_to_destination',
            startedAt: '2026-03-11T18:00:00.000Z',
            phaseStartedAt: '2026-03-11T18:00:00.000Z',
            phaseFinishAt: '2026-03-11T18:00:10.000Z',
            returnOriginProgress: null,
            quantity: 0,
            quantityTarget: 500,
            cargoCapacity: 500,
            estimatedAsteroidRemainingUnits: 1000,
            asteroidRemainingUnitsAtLaunch: null,
            miningRateUnitsPerMin: 60,
            travelMs: 300_000,
          },
          {
            id: 'op-2',
            asteroidId: 'ast-2',
            status: 'mining',
            startedAt: '2026-03-11T18:00:00.000Z',
            phaseStartedAt: '2026-03-11T18:00:00.000Z',
            phaseFinishAt: '2026-03-11T18:00:10.000Z',
            returnOriginProgress: null,
            quantity: 0,
            quantityTarget: 500,
            cargoCapacity: 500,
            estimatedAsteroidRemainingUnits: 900,
            asteroidRemainingUnitsAtLaunch: 900,
            miningRateUnitsPerMin: 60,
            travelMs: 300_000,
          },
        ],
      },
    )

    expect(spies.setLineDash).toHaveBeenCalled()
    expect(spies.lineTo).toHaveBeenCalled()
    expect(spies.arc).toHaveBeenCalled()
  })

  it('renders returning rig from return origin progress instead of asteroid', () => {
    const { context, spies } = createCanvasContextDouble()

    drawMiningOperationOverlays(
      context,
      { scale: 1, offsetX: 0, offsetY: 0 },
      {
        playerStation: { id: 'station-1', x: 0, y: 0 },
        targetByOperationId: new Map([['op-1', { x: 100, y: 0 }]]),
        nowMs: Date.parse('2026-03-11T18:00:05.000Z'),
        operations: [
          {
            id: 'op-1',
            asteroidId: 'ast-1',
            status: 'returning',
            startedAt: '2026-03-11T18:00:00.000Z',
            phaseStartedAt: '2026-03-11T18:00:00.000Z',
            phaseFinishAt: '2026-03-11T18:00:10.000Z',
            returnOriginProgress: 0.25,
            quantity: 0,
            quantityTarget: 500,
            cargoCapacity: 500,
            estimatedAsteroidRemainingUnits: 1000,
            asteroidRemainingUnitsAtLaunch: null,
            miningRateUnitsPerMin: 60,
            travelMs: 300_000,
          },
        ],
      },
    )

    const arcCalls = spies.arc.mock.calls
    expect(arcCalls).toHaveLength(1)
    expect(arcCalls[0]?.[0]).toBeCloseTo(12.5, 5)
    expect(arcCalls[0]?.[1]).toBeCloseTo(0, 5)
  })

  it('falls back to asteroid-origin return path when return origin progress is null', () => {
    const { context, spies } = createCanvasContextDouble()

    drawMiningOperationOverlays(
      context,
      { scale: 1, offsetX: 0, offsetY: 0 },
      {
        playerStation: { id: 'station-1', x: 0, y: 0 },
        targetByOperationId: new Map([['op-1', { x: 100, y: 0 }]]),
        nowMs: Date.parse('2026-03-11T18:00:05.000Z'),
        operations: [
          {
            id: 'op-1',
            asteroidId: 'ast-1',
            status: 'returning',
            startedAt: '2026-03-11T18:00:00.000Z',
            phaseStartedAt: '2026-03-11T18:00:00.000Z',
            phaseFinishAt: '2026-03-11T18:00:10.000Z',
            returnOriginProgress: null,
            quantity: 0,
            quantityTarget: 500,
            cargoCapacity: 500,
            estimatedAsteroidRemainingUnits: 1000,
            asteroidRemainingUnitsAtLaunch: null,
            miningRateUnitsPerMin: 60,
            travelMs: 300_000,
          },
        ],
      },
    )

    const arcCalls = spies.arc.mock.calls
    expect(arcCalls).toHaveLength(1)
    expect(arcCalls[0]?.[0]).toBeCloseTo(50, 5)
    expect(arcCalls[0]?.[1]).toBeCloseTo(0, 5)
  })
})
