import { describe, expect, it } from 'vitest'
import { buildJournalEvent, fixtureId } from '../../test/fixtures/apiResponses'
import { buildEmptyAwaySummary } from '../../test/fixtures/awaySummary'
import { buildTestCatalog } from '../../test/fixtures/catalog'
import { buildBuildingRow } from '../../test/fixtures/stationRows'
import { awaySummarySections, idleItems, isAwaySummaryEmpty } from './awaySummaryModel'

const catalog = buildTestCatalog()

describe('isAwaySummaryEmpty', () => {
  it('is true only without journal entries and closed contracts', () => {
    expect(isAwaySummaryEmpty(buildEmptyAwaySummary())).toBe(true)
    expect(isAwaySummaryEmpty(buildEmptyAwaySummary({ entry_count: 1 }))).toBe(false)
  })
})

describe('idleItems', () => {
  const refinery = (overrides: Parameters<typeof buildBuildingRow>[0] = {}) =>
    buildBuildingRow({ building_type: 'refinery', level: 1, ...overrides })

  it('lists the rigs at home and the factories without a job, with where to go', () => {
    expect(
      idleItems(
        { buildings: [refinery()], activeMiningOperations: [], miningRigCapacity: 2 },
        catalog,
      ),
    ).toEqual([
      { text: '2 mining rigs at home', link: { to: '/map', label: 'Open the map' } },
      {
        text: 'Refinery without a job',
        link: { to: '/station?building=refinery', label: 'Open the Refinery' },
      },
    ])
  })

  it('leaves out other buildings, and a factory that is still being built', () => {
    const buildings = [
      buildBuildingRow({ building_type: 'storage', level: 1 }),
      refinery({ level: 0 }),
    ]
    expect(
      idleItems({ buildings, activeMiningOperations: [], miningRigCapacity: 0 }, catalog),
    ).toEqual([])
  })
})

describe('awaySummarySections', () => {
  it('leaves out every section with nothing in it', () => {
    expect(awaySummarySections(buildEmptyAwaySummary({ entry_count: 3 }), catalog)).toEqual([])
  })

  it('names what happened with the catalog, in a fixed order', () => {
    const summary = buildEmptyAwaySummary({
      entry_count: 20,
      resources_mined: [
        { resource_key: 'metals', amount: 1_200 },
        { resource_key: 'water', amount: 31 },
      ],
      buildings_completed: [
        { building_type: 'refinery', level: 1 },
        { building_type: 'storage', level: 3 },
      ],
      factory_batches: [{ blueprint_id: 'refine_metal_plates', batches: 1, cycles: 6 }],
      hub_trips: {
        arrivals: 2,
        proceeds_credits: 4_200,
        goods_received: [{ resource_key: 'water', amount: 12 }],
      },
      deliveries: {
        meetings: 1,
        reward_credits: 1_500,
        goods_delivered: [{ resource_key: 'metal_plates', amount: 3 }],
      },
      warnings: {
        count: 7,
        latest: [
          buildJournalEvent({
            id: fixtureId(1),
            importance: 'warning',
            description: 'Water ran out.',
          }),
          buildJournalEvent({ id: fixtureId(2), importance: 'warning', description: 'Too hot.' }),
        ],
      },
      contracts: [
        {
          contract_id: fixtureId(9),
          hub_id: 'ares_depot',
          resource_id: 'metal_plates',
          closed_at: '2026-12-21T00:00:00.000Z',
          demand_units: 20,
          committed_units: 20,
          filled: true,
          reward_per_unit_credits: 400,
          own_units: 4,
          own_reward_credits: 1_600,
          rank: 2,
          total_contributors: 3,
          reputation_bonus: 800,
        },
      ],
    })

    const sections = awaySummarySections(summary, catalog)
    expect(sections.flatMap(({ lines }) => lines.flatMap(({ gains }) => gains))).toEqual([
      'metals',
      'water',
      'credits',
      'water',
      'credits',
    ])
    expect(
      sections.map(({ title, lines }) => ({ title, lines: lines.map(({ text }) => text) })),
    ).toEqual([
      { title: 'Mining', lines: ['1,200 Metals', '31 Water Ice'] },
      { title: 'Construction', lines: ['Refinery built.', 'Storage upgraded to level 3.'] },
      { title: 'Production', lines: ['Metal Plating: 1 batch finished, 6 cycles.'] },
      {
        title: 'Hub trips',
        lines: ['2 freighters reached a hub: 4,200 cr of sales.', 'Goods received: 12 Water Ice.'],
      },
      {
        title: 'Deliveries',
        lines: [
          '1 freighter met the Aldrin Cycler: 1,500 cr of contract rewards.',
          'Goods delivered: 3 Metal Plates.',
        ],
      },
      {
        title: 'Contracts closed',
        lines: [
          'Metal Plates: filled, 20 / 20 units. You delivered 4 units (rank 2 of 3) for 1,600 cr and 1,600 reputation plus a bonus of 800.',
        ],
      },
      { title: 'Warnings', lines: ['Water ran out.', 'Too hot.', 'And 5 more.'] },
    ])
  })

  it('names an id the catalog does not list by itself', () => {
    const summary = buildEmptyAwaySummary({
      entry_count: 1,
      resources_mined: [{ resource_key: 'retired_ore', amount: 2 }],
    })

    expect(awaySummarySections(summary, catalog)).toEqual([
      { title: 'Mining', lines: [{ text: '2 retired_ore', gains: ['retired_ore'], amount: 2 }] },
    ])
  })
})
