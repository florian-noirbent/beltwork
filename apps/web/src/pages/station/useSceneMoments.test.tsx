import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { recentActionPoint } from '../../features/effects/actionFeedback'
import { playFlight } from '../../features/effects/effectsStage'
import { findGainOrigin } from '../../features/effects/gainOrigin'
import { onMoment, type GameMoment } from '../../features/effects/gameMoments'
import { StationContext, type StationContextValue } from '../../features/station/stationContext'
import { buildFactoryJob } from '../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { buildBuildingRow } from '../../test/fixtures/stationRows'
import type { BuildingRow } from '../../types/app'
import { createBuildingMotion } from './render/buildingMotion'
import { useSceneMoments } from './useSceneMoments'

vi.mock('../../features/effects/effectsStage', async (load) => ({
  ...(await load<object>()),
  playFlight: vi.fn(),
}))
vi.mock('../../features/effects/actionFeedback', () => ({ recentActionPoint: vi.fn() }))

const playerStation = {
  id: 's',
  x: 0,
  y: 0,
  course: null,
  tier: { tier: 1, name: 'Outpost', totalLevels: 1, minTotalLevels: 0, next: null },
}
const idle: BuildingRow = {
  ...buildBuildingRow({ level: 2, status: 'idle', factory_job: null }),
  nextLevel: {
    level: 3,
    cost: [{ resourceKey: 'metal_plates', amount: 5 }],
    durationSec: 60,
    unmetPrerequisites: [],
    effects: [],
    lifeSupportGateLevel: null,
  },
}
const upgrading: BuildingRow = { ...idle, status: 'upgrading' }

function renderMoments(buildings: BuildingRow[]) {
  let station: StationContextValue
  const show = (next: BuildingRow[]) => {
    station = buildStationContextValue({ playerStation, buildings: next })
  }
  show(buildings)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <CatalogTestProvider>
      <StationContext.Provider value={station}>
        <span data-effect-target="storage" />
        {children}
      </StationContext.Provider>
    </CatalogTestProvider>
  )
  const containerRef = { current: document.createElement('div') }
  const motion = createBuildingMotion(() => false)
  const camera = { scale: 1, offsetX: 0, offsetY: 0 }
  const view = renderHook(() => useSceneMoments({ containerRef, camera, motion, trips: [] }), {
    wrapper,
  })
  return {
    kinds: () => [...view.result.current].map(({ kind, label }) => [kind, label]),
    update: (next: BuildingRow[]) => {
      show(next)
      view.rerender()
    },
  }
}

beforeEach(() => {
  vi.mocked(playFlight).mockClear()
  vi.mocked(recentActionPoint).mockReturnValue(null)
})

describe('useSceneMoments', () => {
  it('shows nothing of the first snapshot', () => {
    expect(renderMoments([upgrading]).kinds()).toEqual([])
  })

  it('lets the cost fly for an order of the player, and not for a job that starts on its own', () => {
    const queued = renderMoments([idle])
    queued.update([upgrading])
    expect(queued.kinds()).toEqual([['ordered', '']])
    expect(playFlight).not.toHaveBeenCalled()

    vi.mocked(recentActionPoint).mockReturnValue({ x: 0, y: 0 })
    renderMoments([idle]).update([upgrading])
    expect(playFlight).toHaveBeenCalledOnce()
  })

  it('shows a reached level once, also when an older snapshot comes in between', () => {
    const told: GameMoment[] = []
    const stop = onMoment((moment) => told.push(moment))
    const station = renderMoments([upgrading])
    const done = { ...idle, level: 3 }
    station.update([done])
    station.update([upgrading])
    station.update([done])
    stop()
    expect(station.kinds().filter(([kind]) => kind === 'finished')).toEqual([
      ['finished', 'Level 3'],
    ])
    expect(told).toEqual(['build.finished'])
  })

  it('knows the factory that made the goods', () => {
    const at = (cycles_completed: number) => ({
      ...idle,
      factoryJob: buildBuildingRow({
        factory_job: buildFactoryJob({ blueprint_id: 'refine_metal_plates', cycles_completed }),
      }).factoryJob,
    })
    const station = renderMoments([at(1)])
    expect(findGainOrigin('metal_plates')).toBeNull()
    station.update([at(2)])
    expect(findGainOrigin('metal_plates')?.moment).toBe('factory.cycle')
    expect(findGainOrigin('credits')).toBeNull()
  })
})
