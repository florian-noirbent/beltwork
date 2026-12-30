import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { findGainOrigin } from '../../features/effects/gainOrigin'
import { announceMoment } from '../../features/effects/gameMoments'
import { toStationSnapshot } from '../../features/station/snapshotMapping'
import {
  buildActiveMiningOperation,
  buildStationSnapshotResponse,
} from '../../test/fixtures/apiResponses'
import type { ActiveMiningOperationRow, MapAsteroid, MapElement } from '../../types/app'
import { useMapMoments } from './useMapMoments'

const [baseOperation] = toStationSnapshot(
  buildStationSnapshotResponse({ active_mining_operations: [buildActiveMiningOperation()] }),
).activeMiningOperations

const asteroid = (id: string): MapAsteroid => ({
  id,
  x: 10,
  y: 0,
  drift: { x: 0, y: 0 },
  isScanned: true,
  inScanRange: true,
})

function returning(): ActiveMiningOperationRow {
  const now = new Date().toISOString()
  return {
    ...baseOperation,
    asteroidId: 'mined',
    status: 'returning',
    phaseStartedAt: now,
    phaseFinishAt: now,
  }
}

type Changing = {
  operations: readonly ActiveMiningOperationRow[]
  asteroids: readonly MapAsteroid[]
  selectedElement?: MapElement | null
}

function renderMoments(initial: Changing) {
  const fixed = {
    containerRef: { current: document.createElement('div') },
    camera: { scale: 1, offsetX: 0, offsetY: 0 },
    playerStation: { x: 0, y: 0 },
    targetByOperationId: new Map(),
    trips: [],
    hubById: new Map(),
    nowMs: 0,
    selectedElement: null,
  }
  const view = renderHook((props: Changing) => useMapMoments({ ...fixed, ...props }), {
    initialProps: initial,
  })
  return {
    kinds: () => [...view.result.current].map(({ kind }) => kind),
    update: (props: Changing) => view.rerender(props),
  }
}

describe('useMapMoments', () => {
  it('shows nothing of the first snapshot', () => {
    expect(
      renderMoments({ operations: [returning()], asteroids: [asteroid('a')] }).kinds(),
    ).toEqual([])
  })

  it('shows a rig that comes home, and says that the goods come from it', () => {
    const asteroids = [asteroid('mined')]
    const map = renderMoments({ operations: [returning()], asteroids })
    expect(findGainOrigin('metals')).toBeNull()
    map.update({ operations: [], asteroids })
    expect(map.kinds()).toEqual(['arrival'])
    expect(findGainOrigin('metals')?.moment).toBe('rig.returned')
  })

  it('breaks an asteroid that the player mined, and lets others go quietly', () => {
    const operations = [returning()]
    const map = renderMoments({ operations, asteroids: ['mined', 'other', 'a'].map(asteroid) })
    map.update({ operations, asteroids: [asteroid('a')] })
    expect(map.kinds()).toEqual(['emptied'])
  })

  it('shows a scan of the player, and not a new date of the last scan', () => {
    const operations: ActiveMiningOperationRow[] = []
    const selectedElement: MapElement = { type: 'asteroid', data: asteroid('a') }
    const map = renderMoments({ operations, asteroids: [asteroid('a')], selectedElement })
    const asteroids = [{ ...asteroid('a'), scannedAt: '2026-01-01T00:00:00.000Z' }]
    map.update({ operations, asteroids, selectedElement })
    expect(map.kinds()).toEqual(['select'])
    announceMoment('scan.done')
    expect(map.kinds()).toEqual(['select', 'scan'])
  })
})
