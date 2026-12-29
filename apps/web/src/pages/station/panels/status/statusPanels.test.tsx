import type { StationBuilding, StationStatus } from '@beltwork/contracts'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { buildBuildingNextLevel, fixtureId } from '../../../../test/fixtures/apiResponses'
import { CatalogTestProvider } from '../../../../test/fixtures/CatalogTestProvider'
import {
  buildBuildingRow,
  buildStationPanelContext,
  buildStationStatusRow,
} from '../../../../test/fixtures/stationRows'
import { renderBuildingPanel } from '../buildingPanels'
import type { BuildingPanelData } from '../types'

/** With a station status. */
function renderPanel(
  building: Partial<StationBuilding> & Pick<StationBuilding, 'building_type'>,
  buildingName: string,
  status: Partial<StationStatus> = {},
) {
  const row = buildBuildingRow({ id: fixtureId(205), ...building })
  const data: BuildingPanelData = {
    buildingId: row.id,
    buildingType: row.type,
    buildingName,
    slotIndex: row.slotIndex,
    level: row.level,
    status: row.status,
    factoryJob: row.factoryJob,
    upgradeStartedAt: row.upgradeStartedAt,
    upgradeFinishAt: row.upgradeFinishAt,
    nextLevel: row.nextLevel,
  }
  const context = buildStationPanelContext({ stationStatus: buildStationStatusRow(status) })
  return render(<CatalogTestProvider>{renderBuildingPanel({ data, context })}</CatalogTestProvider>)
}

/** As `label: value` lines. */
function figuresOf(title: string): string[] {
  const list = screen.getByRole('region', { name: title })
  return within(list)
    .getAllByRole('term')
    .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`)
}

describe('constraint panels', () => {
  describe('fusion reactor', () => {
    it('shows generation against demand, the water it burns and the generation of the next level', () => {
      renderPanel(
        {
          building_type: 'fusion_reactor',
          next_level: buildBuildingNextLevel({
            effects: [{ kind: 'power_generation_w', current: 120_000, next: 153_600 }],
          }),
        },
        'Fusion Reactor',
        {
          burned_resources: [
            {
              resource_key: 'water',
              rate_millionths_per_ms: 80,
              dry: false,
              dry_at: new Date(Date.now() + 1_250_000).toISOString(),
            },
          ],
        },
      )

      expect(screen.getByRole('meter', { name: 'Power' })).toHaveAttribute(
        'aria-valuetext',
        '35 kW of 120 kW',
      )
      expect(screen.queryByText(/power factor/i)).not.toBeInTheDocument()
      expect(screen.getByRole('list', { name: 'Burned resources' })).toHaveTextContent(
        /Water Ice: burns 288 per hour, lasts 20m 5\ds/,
      )
      expect(screen.getByRole('list', { name: 'Effect of the next level' })).toHaveTextContent(
        'Power generation (with water): 120 kW -> 153.6 kW',
      )
    })

    it('shows a throttled station and a dry reactor at its baseline', () => {
      renderPanel({ building_type: 'fusion_reactor' }, 'Fusion Reactor', {
        power: { generation_w: 80_000, demand_w: 188_606, factor_permille: 424 },
        burned_resources: [
          { resource_key: 'water', rate_millionths_per_ms: 80, dry: true, dry_at: null },
        ],
      })

      expect(screen.getByRole('meter', { name: 'Power' })).toHaveAttribute(
        'aria-valuetext',
        '188.6 kW of 80 kW',
      )
      expect(screen.getByText('Power factor: 42.4%')).toBeInTheDocument()
      expect(screen.getByRole('list', { name: 'Burned resources' })).toHaveTextContent(
        'Water Ice: burns 288 per hour, dry',
      )
    })
  })

  describe('burned resources', () => {
    it('says that a resource without a dry instant that is not dry outlasts the count', () => {
      renderPanel({ building_type: 'fusion_reactor' }, 'Fusion Reactor', {
        burned_resources: [
          { resource_key: 'water', rate_millionths_per_ms: 80, dry: false, dry_at: null },
        ],
      })

      expect(screen.getByRole('list', { name: 'Burned resources' })).toHaveTextContent(
        'Water Ice: burns 288 per hour, lasts longer than the game can count',
      )
    })
  })

  describe('radiators', () => {
    it('shows heat against dissipation, throttled, and the dissipation of the next level', () => {
      renderPanel(
        {
          building_type: 'radiators',
          next_level: buildBuildingNextLevel({
            effects: [{ kind: 'heat_dissipation_mhps', current: 3_600, next: 4_248 }],
          }),
        },
        'Radiators',
        {
          heat: { production_mhps: 4_460, dissipation_mhps: 3_600, factor_permille: 807 },
          efficiency_permille: 807,
          slowdown_reason: 'too_hot',
        },
      )

      expect(screen.getByRole('meter', { name: 'Heat' })).toHaveAttribute(
        'aria-valuetext',
        '4.46 hps of 3.6 hps',
      )
      expect(screen.getByText('Factories at 80.7% speed: too hot')).toBeInTheDocument()
      expect(screen.getByRole('list', { name: 'Effect of the next level' })).toHaveTextContent(
        'Heat dissipation: 3.6 hps -> 4.25 hps',
      )
    })
  })

  describe('life support', () => {
    it('shows the factory level it allows and its next level, supplied', () => {
      renderPanel(
        {
          building_type: 'life_support',
          level: 2,
          next_level: buildBuildingNextLevel({
            level: 3,
            effects: [{ kind: 'factory_level_gate', current: 2, next: 3 }],
          }),
        },
        'Life Support',
      )

      expect(figuresOf('Life support')).toEqual([
        'Highest factory level: 2',
        'Life support: Supplied',
        'Factory speed: Factories at full speed',
      ])
      expect(screen.getByRole('list', { name: 'Effect of the next level' })).toHaveTextContent(
        'Highest factory level: 2 -> 3',
      )
    })

    it('says when it is dry and the factories run at their slowest', () => {
      renderPanel({ building_type: 'life_support' }, 'Life Support', {
        burned_resources: [
          { resource_key: 'water', rate_millionths_per_ms: 80, dry: true, dry_at: null },
        ],
        life_support_dry: true,
        efficiency_permille: 250,
        slowdown_reason: 'no_water',
      })

      expect(figuresOf('Life support')).toEqual([
        'Highest factory level: 2',
        'Life support: Dry: factories run at their slowest',
        'Factory speed: Factories at 25% speed: life support has no water',
      ])
      expect(screen.getByRole('list', { name: 'Burned resources' })).toHaveTextContent('dry')
    })
  })

  describe('storage', () => {
    it('shows use against capacity and the capacity of the next level', () => {
      renderPanel(
        {
          building_type: 'storage',
          next_level: buildBuildingNextLevel({
            effects: [{ kind: 'storage_capacity_cm3', current: 60_000_000, next: 100_000_000 }],
          }),
        },
        'Storage',
      )

      expect(screen.getByRole('meter', { name: 'Storage' })).toHaveAttribute(
        'aria-valuetext',
        '15 m³ of 60 m³',
      )
      expect(screen.queryByText(/over capacity/i)).not.toBeInTheDocument()
      expect(screen.getByRole('list', { name: 'Effect of the next level' })).toHaveTextContent(
        'Storage capacity: 60 m³ -> 100 m³',
      )
    })

    it('says when the station is over capacity', () => {
      renderPanel({ building_type: 'storage' }, 'Storage', {
        storage: { used_cm3: 64_200_000, capacity_cm3: 60_000_000, over_capacity: true },
      })

      expect(screen.getByRole('meter', { name: 'Storage' })).toHaveAttribute(
        'aria-valuetext',
        '64.2 m³ of 60 m³',
      )
      expect(
        screen.getByText('Over capacity: factories wait and no rig launches'),
      ).toBeInTheDocument()
    })
  })
})
