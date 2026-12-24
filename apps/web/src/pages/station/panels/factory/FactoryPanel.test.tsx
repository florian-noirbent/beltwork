import type { StationBuilding } from '@beltwork/contracts'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  buildBuildingNextLevel,
  buildFactoryJob,
  fixtureId,
} from '../../../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../../../test/fixtures/CatalogTestProvider'
import { buildBuildingRow, buildStationPanelContext } from '../../../../test/fixtures/stationRows'
import type { InventoryRow } from '../../../../types/app'
import { renderBuildingPanel } from '../buildingPanels'
import type { BuildingPanelData, StationPanelContext } from '../types'

const CYCLE_START_MS = Date.parse('2026-03-12T17:00:00.000Z')

/**
 * Panel data of a refinery (by default) of the station snapshot fixture, mapped as the app maps it.
 *
 * @param overrides Fields of the `stationBuildingSchema` body of the building.
 * @returns The data a building panel receives.
 */
function panelData(overrides: Partial<StationBuilding> = {}): BuildingPanelData {
  const building = buildBuildingRow({
    id: fixtureId(202),
    building_type: 'refinery',
    slot_index: 3,
    ...overrides,
  })
  return {
    buildingId: building.id,
    buildingType: building.type,
    buildingName: building.type === 'assembler' ? 'Assembler' : 'Refinery',
    slotIndex: building.slotIndex,
    level: building.level,
    status: building.status,
    factoryJob: building.factoryJob,
    upgradeStartedAt: building.upgradeStartedAt,
    upgradeFinishAt: building.upgradeFinishAt,
    nextLevel: building.nextLevel,
  }
}

function renderPanel(data: BuildingPanelData, context: StationPanelContext) {
  return render(<CatalogTestProvider>{renderBuildingPanel({ data, context })}</CatalogTestProvider>)
}

const metals = (amount: number): InventoryRow => ({ resourceKey: 'metals', amount })

describe('FactoryPanel', () => {
  describe('idle', () => {
    it('says no blueprint runs and offers the unlocked blueprint with its recipe', () => {
      renderPanel(panelData(), buildStationPanelContext({ inventory: [metals(12)] }))

      expect(
        within(screen.getByRole('region', { name: 'Current job' })).getByText(/idle/i),
      ).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: 'Metal Plating' })).toBeChecked()
      const inputs = screen.getByRole('list', { name: 'Inputs per cycle' })
      expect(within(inputs).getByText('4 Metals')).toBeInTheDocument()
      expect(within(inputs).getByText('held 12')).toBeInTheDocument()
      expect(
        within(screen.getByRole('list', { name: 'Outputs per cycle' })).getByText('1 Metal Plates'),
      ).toBeInTheDocument()
      expect(screen.getByText(/Base cycle time: 30 s/)).toBeInTheDocument()
      expect(
        screen.queryByRole('region', { name: 'Why this factory is not at full speed' }),
      ).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Stop production' })).not.toBeInTheDocument()
    })

    it('starts a continuous job of the selected blueprint', () => {
      const context = buildStationPanelContext()
      renderPanel(panelData(), context)

      fireEvent.click(screen.getByRole('button', { name: 'Start production' }))

      expect(context.onStartProduction).toHaveBeenCalledWith(fixtureId(202), {
        blueprintId: 'refine_metal_plates',
        mode: 'continuous',
      })
    })

    it('starts a batch bounded by the catalog, not by a number of its own', () => {
      const context = buildStationPanelContext()
      renderPanel(panelData(), context)

      fireEvent.click(screen.getByRole('radio', { name: 'Batch' }))
      const cycles = screen.getByRole('spinbutton', { name: 'Cycles' })
      expect(cycles).toHaveAttribute('max', '50')
      expect(screen.getByText('A whole number from 1 to 50.')).toBeInTheDocument()

      for (const invalid of ['51', '0', '2.5', '']) {
        fireEvent.change(cycles, { target: { value: invalid } })
        expect(cycles).toHaveAttribute('aria-invalid', 'true')
        expect(screen.getByRole('button', { name: 'Start production' })).toBeDisabled()
      }

      fireEvent.change(cycles, { target: { value: '50' } })
      expect(cycles).toHaveAttribute('aria-invalid', 'false')
      fireEvent.click(screen.getByRole('button', { name: 'Start production' }))

      expect(context.onStartProduction).toHaveBeenCalledWith(fixtureId(202), {
        blueprintId: 'refine_metal_plates',
        mode: 'batch',
        batchCount: 50,
      })
    })

    it('disables the commands while a station action is pending', () => {
      renderPanel(panelData(), buildStationPanelContext({ isActionPending: true }))

      expect(screen.getByRole('button', { name: 'Start production' })).toBeDisabled()
    })
  })

  describe('running', () => {
    const running = {
      factory_job: buildFactoryJob({
        target_cycles: 10,
        cycles_completed: 3,
        cycle_started_at: new Date(CYCLE_START_MS).toISOString(),
        cycle_finish_at: new Date(CYCLE_START_MS + 60_000).toISOString(),
      }),
    }

    it('draws the cycle progress for the live clock, from cycle_started_at to cycle_finish_at', () => {
      vi.useFakeTimers()
      vi.setSystemTime(CYCLE_START_MS + 15_000)
      renderPanel(panelData(running), buildStationPanelContext())

      const job = screen.getByRole('region', { name: 'Current job' })
      expect(within(job).getByText('Metal Plating')).toBeInTheDocument()
      expect(within(job).getByText('Running')).toBeInTheDocument()
      expect(within(job).getByText('Batch: 3 of 10 cycles completed')).toBeInTheDocument()
      expect(within(job).getByRole('progressbar', { name: 'Cycle progress' })).toHaveAttribute(
        'aria-valuenow',
        '25',
      )
      expect(within(job).getByText('Cycle time: 1 min, ends in 45 s')).toBeInTheDocument()

      act(() => {
        vi.advanceTimersByTime(30_000)
      })
      expect(screen.getByRole('progressbar', { name: 'Cycle progress' })).toHaveAttribute(
        'aria-valuenow',
        '75',
      )
    })

    it('runs the live clock while the job runs, and not once it is blocked', () => {
      vi.useFakeTimers()
      vi.setSystemTime(CYCLE_START_MS)
      const view = renderPanel(panelData(running), buildStationPanelContext())
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      const data = panelData({
        factory_job: buildFactoryJob({
          status: 'blocked',
          blocked_reason: 'missing_inputs',
          cycle_started_at: null,
          cycle_finish_at: null,
        }),
      })
      view.rerender(
        <CatalogTestProvider>
          {renderBuildingPanel({ data, context: buildStationPanelContext() })}
        </CatalogTestProvider>,
      )
      expect(vi.getTimerCount()).toBe(0)
    })

    it('stops the job, and offers to replace it with a new order', () => {
      const context = buildStationPanelContext()
      renderPanel(panelData(running), context)

      expect(screen.getByText('Stopping returns the inputs of the running cycle.')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: 'Stop production' }))
      expect(context.onStopProduction).toHaveBeenCalledWith(fixtureId(202))

      expect(screen.getByRole('button', { name: 'Replace job' })).toBeEnabled()
    })

    it('selects the blueprint of the running job in the picker', () => {
      renderPanel(
        panelData({
          level: 2,
          factory_job: buildFactoryJob({ blueprint_id: 'refine_coolant_cells' }),
        }),
        buildStationPanelContext(),
      )

      expect(screen.getByRole('radio', { name: 'Coolant Cell Filling' })).toBeChecked()
      expect(screen.getByRole('radio', { name: 'Metal Plating' })).not.toBeChecked()
    })
  })

  describe('blocked', () => {
    it('names the missing inputs of one cycle against what the station holds', () => {
      renderPanel(
        panelData({
          factory_job: buildFactoryJob({
            status: 'blocked',
            blocked_reason: 'missing_inputs',
            cycle_started_at: null,
            cycle_finish_at: null,
          }),
        }),
        buildStationPanelContext({ inventory: [metals(2)] }),
      )

      expect(
        within(screen.getByRole('region', { name: 'Current job' })).getByText('Blocked'),
      ).toBeInTheDocument()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      const notice = screen.getByRole('region', { name: 'Why this factory is not at full speed' })
      expect(within(notice).getByText('Missing inputs')).toBeInTheDocument()
      expect(
        within(within(notice).getByRole('list', { name: 'Missing inputs' })).getByText(
          'Metals: 4 per cycle, 2 held',
        ),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Stop production' })).toBeEnabled()
    })

    it('says storage is full', () => {
      renderPanel(
        panelData({
          factory_job: buildFactoryJob({
            status: 'blocked',
            blocked_reason: 'storage_full',
            cycle_started_at: null,
            cycle_finish_at: null,
          }),
        }),
        buildStationPanelContext({ inventory: [metals(500)] }),
      )

      const notice = screen.getByRole('region', { name: 'Why this factory is not at full speed' })
      expect(within(notice).getByText('Storage full')).toBeInTheDocument()
      expect(within(notice).queryByText('Missing inputs')).not.toBeInTheDocument()
    })
  })

  describe('completed', () => {
    it('shows the finished batch, clears it, and starts a new job without replacing one', () => {
      const context = buildStationPanelContext()
      renderPanel(
        panelData({
          factory_job: buildFactoryJob({
            status: 'completed',
            target_cycles: 10,
            cycles_completed: 10,
            cycle_started_at: null,
            cycle_finish_at: null,
          }),
        }),
        context,
      )

      const job = screen.getByRole('region', { name: 'Current job' })
      expect(within(job).getByText('Batch complete')).toBeInTheDocument()
      expect(within(job).getByText('Batch: 10 of 10 cycles completed')).toBeInTheDocument()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('region', { name: 'Why this factory is not at full speed' }),
      ).not.toBeInTheDocument()

      fireEvent.click(within(job).getByRole('button', { name: 'Clear job' }))
      expect(context.onStopProduction).toHaveBeenCalledWith(fixtureId(202))
      expect(screen.getByRole('button', { name: 'Start production' })).toBeEnabled()
    })
  })

  describe('slowed', () => {
    it.each([
      ['low_power', 'Low power'],
      ['too_hot', 'Too hot'],
      ['no_water', 'No water'],
    ] as const)('names the slowdown reason %s of the snapshot', (reason, title) => {
      renderPanel(
        panelData({ factory_job: buildFactoryJob({ slowdown_reason: reason }) }),
        buildStationPanelContext(),
      )

      const notice = screen.getByRole('region', { name: 'Why this factory is not at full speed' })
      expect(within(notice).getByText(title)).toBeInTheDocument()
      expect(within(notice).getByText('Next cycle not at full speed')).toBeInTheDocument()
      expect(
        within(notice).getByText('The running cycle keeps the speed it started at.'),
      ).toBeInTheDocument()
      expect(
        within(screen.getByRole('region', { name: 'Current job' })).getByText('Running'),
      ).toBeInTheDocument()
    })

    it('lists a blocked reason and a slowdown reason together, the blocked one first', () => {
      renderPanel(
        panelData({
          factory_job: buildFactoryJob({
            status: 'blocked',
            blocked_reason: 'storage_full',
            cycle_started_at: null,
            cycle_finish_at: null,
            slowdown_reason: 'too_hot',
          }),
        }),
        buildStationPanelContext(),
      )

      const notice = screen.getByRole('region', { name: 'Why this factory is not at full speed' })
      expect(within(notice).getByText('Not at full speed')).toBeInTheDocument()
      expect(within(notice).queryByText(/running cycle/)).not.toBeInTheDocument()
      expect(
        within(notice)
          .getAllByRole('listitem')
          .map((item) => item.firstChild?.textContent),
      ).toEqual(['Storage full', 'Too hot'])
    })
  })

  describe('locked blueprints', () => {
    it('lists a blueprint above the building level as locked, with the level it needs', () => {
      renderPanel(panelData({ level: 1 }), buildStationPanelContext())

      const locked = screen.getByRole('radio', { name: 'Coolant Cell Filling' })
      expect(locked).toBeDisabled()
      expect(locked).toHaveAccessibleDescription('Requires level 2')
      expect(screen.getByRole('radio', { name: 'Metal Plating' })).toBeEnabled()
    })

    it('unlocks it once the building reaches that level', () => {
      renderPanel(panelData({ level: 2 }), buildStationPanelContext())

      expect(screen.getByRole('radio', { name: 'Coolant Cell Filling' })).toBeEnabled()
      expect(screen.queryByText(/Requires level/)).not.toBeInTheDocument()
    })

    it('locks every blueprint of a building under construction and offers no start', () => {
      renderPanel(
        panelData({
          level: 0,
          status: 'constructing',
          upgrade_started_at: new Date(Date.now() - 30_000).toISOString(),
          upgrade_finish_at: new Date(Date.now() + 30_000).toISOString(),
          next_level: buildBuildingNextLevel({ level: 1, cost: [], duration_sec: 60 }),
        }),
        buildStationPanelContext(),
      )

      expect(screen.getByText('Status: Under construction')).toBeInTheDocument()
      expect(screen.getByRole('progressbar', { name: 'Under construction' })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: 'Metal Plating' })).toBeDisabled()
      expect(screen.getByRole('radio', { name: 'Coolant Cell Filling' })).toBeDisabled()
      expect(screen.getByText('No blueprint is available at this level yet.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Start production' })).toBeDisabled()
    })
  })

  it('ends with the next level and the upgrade action of the shared building shell', () => {
    const onUpgradeBuilding = vi.fn(async () => {})
    renderPanel(
      panelData({
        next_level: buildBuildingNextLevel({
          cost: [{ resource_key: 'metals', amount: 10 }],
          duration_sec: 120,
        }),
      }),
      buildStationPanelContext({ inventory: [metals(12)], onUpgradeBuilding }),
    )

    expect(screen.getByText('Next level: 1 -> 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Upgrade to level 2' }))
    expect(onUpgradeBuilding).toHaveBeenCalledWith(fixtureId(202))
  })

  it('names the life support gate of the next level and disables the upgrade', () => {
    renderPanel(
      panelData({
        level: 2,
        next_level: buildBuildingNextLevel({
          level: 3,
          cost: [{ resource_key: 'metals', amount: 10 }],
          life_support_gate: { allowed_level: 2 },
        }),
      }),
      buildStationPanelContext({ inventory: [metals(12)] }),
    )

    expect(
      screen.getByText('Life support allows factories up to level 2: upgrade Life Support first.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upgrade to level 3' })).toBeDisabled()
  })

  it('serves the assembler too, which runs no blueprint of the fixture catalog', () => {
    renderPanel(panelData({ building_type: 'assembler' }), buildStationPanelContext())

    expect(screen.getByRole('heading', { name: 'Assembler' })).toBeInTheDocument()
    expect(screen.getByText('No blueprint runs in this building.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start production' })).not.toBeInTheDocument()
  })
})
