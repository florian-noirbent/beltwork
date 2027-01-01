import {
  constructionCost,
  netWorthCalculator,
  toQuantity,
  type NetWorthHoldings,
  type StationState,
} from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../../test/testGameConfig.js'
import type {
  StationNetWorthRecount,
  StationNetWorthRow,
  StationNetWorths,
  StoredStationHoldings,
} from '../ports/station-net-worths.js'
import {
  describeStationNetWorthRecountReport,
  netWorthValuationFromCatalog,
  recordStationNetWorth,
  recountStationNetWorths,
} from './station-net-worth.js'

const valuation = {
  resourceValues: new Map([['metals', 100]]),
  buildingCurves: new Map(),
}

/** With the batches it was given. */
function inMemoryStore(): StationNetWorths<string> & {
  rows: Map<string, StationNetWorthRow>
  saves: Array<{ tx: string; stationIds: string[] }>
} {
  const rows = new Map<string, StationNetWorthRow>()
  const saves: Array<{ tx: string; stationIds: string[] }> = []
  return {
    rows,
    saves,
    save(tx, saved) {
      saves.push({ tx, stationIds: saved.map((row) => row.stationId) })
      for (const row of saved) {
        rows.set(row.stationId, row)
      }
      return Promise.resolve()
    },
  }
}

function holdings(metals: number): NetWorthHoldings {
  return {
    walletCredits: 0,
    transitCredits: 0,
    inventory: { metals },
    freighterCargo: {},
    buildings: [],
    waitingBuilds: [],
  }
}

describe('netWorthValuationFromCatalog', () => {
  it('values every resource at its base value and keeps every building curve', () => {
    const fromCatalog = netWorthValuationFromCatalog(testGameCatalog)
    for (const resource of testGameCatalog.config.resources.resources) {
      expect(fromCatalog.resourceValues.get(resource.id)).toBe(resource.base_value_credits)
    }
    for (const building of testGameCatalog.config.buildings.buildings) {
      const curve = fromCatalog.buildingCurves.get(building.id)
      expect(curve && constructionCost(curve, 2)).toEqual(constructionCost(building, 2))
    }
  })
})

describe('recordStationNetWorth', () => {
  it('stores the net worth counted from the state, dated at its lastSimulatedAt', async () => {
    const store = inMemoryStore()
    const state: StationState = {
      id: 'station-1',
      playerId: 'player-1',
      position: { x: 0, y: 0 },
      course: null,
      lastSimulatedAt: 5_000,
      buildings: [],
      inventory: new Map([['metals', toQuantity(3)]]),
      consumptionRemainders: new Map(),
      conditions: [],
      miningOperations: [],
      tradeTrips: [],
      walletCredits: 40,
      transitCredits: 2,
      vipUntil: null,
      waitingBuilds: [],
      waitingTrips: [],
      incomingCrates: [],
      asteroids: new Map(),
    }

    const row = await recordStationNetWorth(
      { netWorths: store, netWorthValuation: valuation },
      'tx',
      state,
    )

    expect(row).toEqual({
      stationId: 'station-1',
      playerId: 'player-1',
      netWorth: {
        credits: 42,
        inventoryCredits: 300,
        freighterCargoCredits: 0,
        buildingsCredits: 0,
        totalCredits: 342,
      },
      updatedAt: 5_000,
    })
    expect(store.saves).toEqual([{ tx: 'tx', stationIds: ['station-1'] }])
  })
})

describe('recountStationNetWorths', () => {
  /** Five stored stations, `s1` to `s5`; `s3` is deleted while its batch is locked. */
  function inMemoryRecount(): StationNetWorthRecount<string> & { batches: string[][] } {
    const stations: StoredStationHoldings[] = [1, 2, 3, 4, 5].map((index) => ({
      stationId: `s${String(index)}`,
      playerId: `p${String(index)}`,
      lastSimulatedAt: index * 1_000,
      holdings: holdings(index),
    }))
    const batches: string[][] = []
    let transactions = 0
    return {
      batches,
      run: (work) => {
        transactions += 1
        return work(`tx${String(transactions)}`)
      },
      lockNextBatch(_tx, after, limit) {
        const batch = stations
          .filter((station) => after === null || station.stationId > after)
          .slice(0, limit)
          .map((station) => station.stationId)
        batches.push(batch)
        return Promise.resolve({
          stationIds: batch.filter((stationId) => stationId !== 's3'),
          lastStationId: batch.at(-1) ?? null,
        })
      },
      recountReputations: () => Promise.resolve(),
      readHoldings(_tx, stationIds) {
        return Promise.resolve(stations.filter((station) => stationIds.includes(station.stationId)))
      },
    }
  }

  it('counts every station in batches, one transaction each, until a batch is empty', async () => {
    const recount = inMemoryRecount()
    const store = inMemoryStore()

    const report = await recountStationNetWorths({
      recount,
      netWorths: store,
      netWorthValuation: valuation,
      batchSize: 2,
    })

    expect(recount.batches).toEqual([['s1', 's2'], ['s3', 's4'], ['s5'], []])
    expect(store.saves).toEqual([
      { tx: 'tx1', stationIds: ['s1', 's2'] },
      { tx: 'tx2', stationIds: ['s4'] },
      { tx: 'tx3', stationIds: ['s5'] },
    ])
    expect(report).toEqual({ counted: 4 })
    const netWorth = netWorthCalculator(valuation)
    expect(store.rows.get('s4')).toEqual({
      stationId: 's4',
      playerId: 'p4',
      netWorth: netWorth(holdings(4)),
      updatedAt: 4_000,
    })
  })

  it('describes its report in one line', () => {
    expect(describeStationNetWorthRecountReport({ counted: 1 })).toBe(
      'Net worth: counted 1 station.',
    )
    expect(describeStationNetWorthRecountReport({ counted: 3 })).toBe(
      'Net worth: counted 3 stations.',
    )
  })
})
