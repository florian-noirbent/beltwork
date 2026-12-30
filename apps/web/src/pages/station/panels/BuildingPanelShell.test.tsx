import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { StationBuilding } from '@beltwork/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CatalogTestProvider } from '../../../test/fixtures/CatalogTestProvider'
import { buildBuildingNextLevel, fixtureId } from '../../../test/fixtures/apiResponses'
import { buildBuildingRow, buildStationPanelContext } from '../../../test/fixtures/stationRows'
import { BuildingPanelShell } from './BuildingPanelShell'
import type { StationPanelContext } from './types'

const NEXT_LEVEL = buildBuildingNextLevel({
  cost: [
    { resource_key: 'metals', amount: 128 },
    { resource_key: 'conductors', amount: 48 },
  ],
})

function renderShell(
  building: Partial<StationBuilding>,
  context: StationPanelContext = buildStationPanelContext(),
  buildingName = 'Refinery',
  showGoToMap = false,
) {
  const row = buildBuildingRow({ building_type: 'refinery', ...building })
  return render(
    <CatalogTestProvider>
      <BuildingPanelShell
        placeholder="Placeholder"
        showGoToMap={showGoToMap}
        data={{
          buildingId: row.id,
          buildingType: 'refinery',
          buildingName,
          slotIndex: row.slotIndex,
          level: row.level,
          status: row.status,
          upgradeStartedAt: row.upgradeStartedAt,
          upgradeFinishAt: row.upgradeFinishAt,
          nextLevel: row.nextLevel,
        }}
        context={context}
      />
    </CatalogTestProvider>,
  )
}

function costLine(name: string) {
  const cost = screen.getByRole('list', { name: 'Cost' })
  const line = within(cost)
    .getAllByRole('listitem')
    .find((item) => item.textContent?.includes(name))
  if (!line) {
    throw new Error(`cost_line_not_found: ${name}`)
  }
  return line
}

describe('BuildingPanelShell', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('titles the panel with the building name it is given', () => {
    renderShell({}, buildStationPanelContext(), 'Survey Array')

    expect(screen.getByRole('heading', { name: 'Survey Array' })).toBeInTheDocument()
  })

  it('puts the button to the map right under the title, only on the panels that ask for it', () => {
    renderShell({}, buildStationPanelContext(), 'Mining Docks', true)

    expect(screen.getByRole('heading', { name: 'Mining Docks' }).nextElementSibling).toBe(
      screen.getByRole('button', { name: 'Go to Map' }),
    )
    cleanup()
    renderShell({})
    expect(screen.queryByRole('button', { name: 'Go to Map' })).not.toBeInTheDocument()
  })

  it('shows an affordable next level with owned amounts and duration, and upgrades on click', () => {
    const onUpgradeBuilding = vi.fn(async () => {})
    renderShell(
      { next_level: NEXT_LEVEL },
      buildStationPanelContext({
        inventory: [
          { resourceKey: 'metals', amount: 500 },
          { resourceKey: 'conductors', amount: 48 },
        ],
        onUpgradeBuilding,
      }),
    )

    expect(costLine('Metals')).toHaveTextContent('500 / 128')
    expect(costLine('Metals')).toHaveAttribute('data-affordable', 'true')
    expect(costLine('Conductors')).toHaveTextContent('48 / 48')
    expect(screen.getByText('4m 21s')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to level 2' }))
    expect(onUpgradeBuilding).toHaveBeenCalledWith(fixtureId(201), false)
  })

  it('queues the level after the running one for a VIP, and lists what waits', () => {
    const running = {
      status: 'upgrading' as const,
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:05:00.000Z',
      next_level: buildBuildingNextLevel({ level: 4, cost: [] }),
    }
    const context = buildStationPanelContext({
      buildings: [buildBuildingRow(running)],
      constructionQueue: {
        capacity: 2,
        jobs: [
          {
            id: 'job-1',
            position: 1,
            buildingId: fixtureId(201),
            buildingType: 'refinery',
            slotIndex: 1,
            level: 3,
          },
        ],
      },
    })
    renderShell(running, context)

    expect(screen.getByText('Upgrading to level 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add upgrade to level 4 to the queue' }))
    expect(context.onUpgradeBuilding).toHaveBeenCalledWith(fixtureId(201), true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel: Upgrade Refinery to level 3' }))
    expect(context.onCancelWaitingBuild).toHaveBeenCalledWith('job-1')
  })

  it('offers a non-VIP nothing more while an upgrade runs', () => {
    const running = {
      status: 'upgrading' as const,
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:05:00.000Z',
      next_level: NEXT_LEVEL,
    }
    renderShell(running, buildStationPanelContext({ buildings: [buildBuildingRow(running)] }))

    expect(screen.queryByRole('region', { name: 'Next level' })).not.toBeInTheDocument()
    expect(screen.queryByText(/queue/i)).not.toBeInTheDocument()
  })

  it('marks the missing resources and disables the upgrade when the station cannot pay', () => {
    renderShell(
      { next_level: NEXT_LEVEL },
      buildStationPanelContext({ inventory: [{ resourceKey: 'metals', amount: 100 }] }),
    )

    expect(costLine('Metals')).toHaveTextContent('100 / 128 (28 missing)')
    expect(costLine('Metals')).toHaveAttribute('data-affordable', 'false')
    expect(costLine('Conductors')).toHaveTextContent('0 / 48 (48 missing)')
    expect(screen.getByRole('button', { name: 'Upgrade to level 2' })).toBeDisabled()
  })

  it('lists unmet prerequisites by catalog name instead of the cost, and disables the upgrade', () => {
    renderShell(
      {
        next_level: {
          ...NEXT_LEVEL,
          unmet_prerequisites: [{ building_type: 'life_support', level: 2, current_level: 1 }],
        },
      },
      buildStationPanelContext(),
    )

    const prerequisites = screen.getByRole('list', { name: 'Unmet prerequisites' })
    expect(prerequisites).toHaveTextContent('Life Support level 2 (current: 1)')
    expect(screen.queryByRole('list', { name: 'Cost' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upgrade to level 2' })).toBeDisabled()
  })

  it('disables the upgrade while another building uses the construction queue', () => {
    const upgradingStorage = buildBuildingRow({
      id: fixtureId(202),
      building_type: 'storage',
      status: 'upgrading',
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:05:00.000Z',
      slot_index: 2,
    })
    renderShell(
      { next_level: { ...NEXT_LEVEL, cost: [] } },
      buildStationPanelContext({ buildings: [upgradingStorage] }),
    )

    expect(screen.getByText('Construction queue busy: Storage is upgrading.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upgrade to level 2' })).toBeDisabled()
  })

  it('shows the running upgrade with a live countdown instead of the upgrade action', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-12T17:01:00.000Z'))
    renderShell({
      status: 'upgrading',
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:04:00.000Z',
      next_level: NEXT_LEVEL,
    })

    expect(screen.getByRole('progressbar', { name: 'Upgrading to level 2' })).toHaveAttribute(
      'aria-valuenow',
      '25',
    )
    expect(screen.getByText('Time left: 3m 00s')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^upgrad/i })).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByText('Time left: 2m 00s')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(120_000)
    })
    expect(screen.getByText('Finishing...')).toBeInTheDocument()
  })

  it('shows a building under construction as such', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-12T17:00:30.000Z'))
    renderShell({
      level: 0,
      status: 'constructing',
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:01:00.000Z',
      next_level: { ...NEXT_LEVEL, level: 1 },
    })

    expect(screen.getByRole('progressbar', { name: 'Under construction' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    )
    expect(screen.getByText('Time left: 30s')).toBeInTheDocument()
  })

  it('asks for a confirmation before it cancels the running upgrade', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-12T17:01:00.000Z'))
    const onCancelConstruction = vi.fn(async () => {})
    renderShell(
      {
        status: 'upgrading',
        upgrade_started_at: '2026-03-12T17:00:00.000Z',
        upgrade_finish_at: '2026-03-12T17:04:00.000Z',
        next_level: NEXT_LEVEL,
      },
      buildStationPanelContext({ onCancelConstruction }),
    )

    expect(
      screen.getByText('Cancelling gives the full cost back to the station.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel upgrade' }))

    expect(screen.getByRole('group', { name: 'Cancel this upgrade?' })).toBeInTheDocument()
    expect(onCancelConstruction).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }))
    expect(onCancelConstruction).toHaveBeenCalledExactlyOnceWith(fixtureId(201))
  })

  it('keeps the upgrade when the player does not confirm, with the focus on the safe answer', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-12T17:01:00.000Z'))
    const onCancelConstruction = vi.fn(async () => {})
    renderShell(
      {
        status: 'upgrading',
        upgrade_started_at: '2026-03-12T17:00:00.000Z',
        upgrade_finish_at: '2026-03-12T17:04:00.000Z',
        next_level: NEXT_LEVEL,
      },
      buildStationPanelContext({ onCancelConstruction }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Cancel upgrade' }))
    const keep = screen.getByRole('button', { name: 'Keep upgrade' })
    expect(keep).toHaveFocus()
    fireEvent.click(keep)

    expect(screen.getByRole('button', { name: 'Cancel upgrade' })).toHaveFocus()
    expect(screen.queryByRole('group', { name: /cancel this/i })).not.toBeInTheDocument()
    expect(onCancelConstruction).not.toHaveBeenCalled()
  })

  it('cancels a construction once confirmed', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-12T17:00:30.000Z'))
    const onCancelConstruction = vi.fn(async () => {})
    renderShell(
      {
        level: 0,
        status: 'constructing',
        upgrade_started_at: '2026-03-12T17:00:00.000Z',
        upgrade_finish_at: '2026-03-12T17:01:00.000Z',
        next_level: { ...NEXT_LEVEL, level: 1 },
      },
      buildStationPanelContext({ onCancelConstruction }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Cancel construction' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel' }))
    expect(onCancelConstruction).toHaveBeenCalledWith(fixtureId(201))
  })

  it('shows no cancel button on an idle building', () => {
    renderShell({ next_level: { ...NEXT_LEVEL, cost: [] } })

    expect(screen.queryByRole('button', { name: /cancel/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/full cost back/)).not.toBeInTheDocument()
  })

  it('hides the cancel button once the finish is past, since the job has completed', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-12T17:03:59.000Z'))
    renderShell({
      status: 'upgrading',
      upgrade_started_at: '2026-03-12T17:00:00.000Z',
      upgrade_finish_at: '2026-03-12T17:04:00.000Z',
      next_level: NEXT_LEVEL,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel upgrade' }))
    expect(screen.getByRole('button', { name: 'Yes, cancel' })).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(screen.getByText('Finishing...')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /cancel/i })).not.toBeInTheDocument()
  })

  it('disables the cancel while a station action is pending', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-12T17:01:00.000Z'))
    renderShell(
      {
        status: 'upgrading',
        upgrade_started_at: '2026-03-12T17:00:00.000Z',
        upgrade_finish_at: '2026-03-12T17:04:00.000Z',
        next_level: NEXT_LEVEL,
      },
      buildStationPanelContext({ isActionPending: true }),
    )

    expect(screen.getByRole('button', { name: 'Cancel upgrade' })).toBeDisabled()
  })

  it('says the maximum level is reached when there is no next level', () => {
    renderShell({ level: 10, next_level: null })

    expect(screen.getByText('Maximum level reached.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /upgrade/i })).not.toBeInTheDocument()
  })

  it('disables the upgrade while a station action is pending', () => {
    renderShell(
      { next_level: { ...NEXT_LEVEL, cost: [] } },
      buildStationPanelContext({ isActionPending: true }),
    )

    expect(screen.getByRole('button', { name: 'Upgrading...' })).toBeDisabled()
  })
})
