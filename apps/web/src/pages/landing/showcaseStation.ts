import { t } from '@lingui/core/macro'
import { gameText } from '../../i18n/gameText'
import type { BuildingRow } from '../../types/app'
import { buildingIconScale, getBuildingIcon } from '../../features/station/iconPaths'
import type { StationSlotEntity } from '../station/panels/types'
import { stationSlotLayout } from '../station/slotLayout'
import type { StationTraffic } from '../station/stationShips'

/**
 * The example stations of the landing page. A visitor has no session, so no catalog: the buildings
 * are listed here, and `showcaseStation.test.ts` checks them against the game config.
 */

type ShowcaseBuilding = { type: string; name: string; level: number; slotIndex: number }

export type ShowcaseStage = {
  id: 'first-day' | 'growing' | 'complete'
  label: string
  description: string
  buildings: readonly ShowcaseBuilding[]
}

/** Of most buildings. It only sizes the art of the examples. */
const SHOWCASE_MAX_LEVEL = 10

function everyBuilding(levels: {
  common: number
  scanner: number
  storage: number
  thrusters: number
}): readonly ShowcaseBuilding[] {
  const { common, scanner, storage, thrusters } = levels
  return [
    { type: 'fusion_reactor', name: gameText('Fusion Reactor'), level: common, slotIndex: 1 },
    { type: 'storage', name: gameText('Storage'), level: storage, slotIndex: 2 },
    { type: 'scanner_survey', name: gameText('Scanner and Survey'), level: scanner, slotIndex: 3 },
    { type: 'mining_docks', name: gameText('Mining Docks'), level: common, slotIndex: 4 },
    { type: 'life_support', name: gameText('Life Support'), level: common, slotIndex: 5 },
    { type: 'refinery', name: gameText('Refinery'), level: common, slotIndex: 6 },
    { type: 'trade_dock', name: gameText('Trade Dock'), level: common, slotIndex: 7 },
    { type: 'radiators', name: gameText('Radiators'), level: common, slotIndex: 8 },
    { type: 'assembler', name: gameText('Assembler'), level: common, slotIndex: 9 },
    {
      type: 'station_thrusters',
      name: gameText('Station Thrusters'),
      level: thrusters,
      slotIndex: 10,
    },
  ]
}

export const showcaseStages: readonly ShowcaseStage[] = [
  {
    id: 'first-day',
    label: t`First day`,
    description: t`A new station has a reactor, storage, a scanner and mining docks.`,
    buildings: [
      { type: 'fusion_reactor', name: gameText('Fusion Reactor'), level: 1, slotIndex: 1 },
      { type: 'storage', name: gameText('Storage'), level: 1, slotIndex: 2 },
      { type: 'scanner_survey', name: gameText('Scanner and Survey'), level: 1, slotIndex: 3 },
      { type: 'mining_docks', name: gameText('Mining Docks'), level: 1, slotIndex: 4 },
    ],
  },
  {
    id: 'growing',
    label: t`Growing`,
    description: t`All ten buildings stand, and their first upgrades are done.`,
    buildings: everyBuilding({ common: 5, scanner: 5, storage: 5, thrusters: 5 }),
  },
  {
    id: 'complete',
    label: t`Fully built`,
    description: t`Every building has reached its last look.`,
    buildings: everyBuilding({ common: 10, scanner: 8, storage: 12, thrusters: 8 }),
  },
]

export function showcaseEntities({ buildings }: ShowcaseStage): StationSlotEntity[] {
  return stationSlotLayout.map((slot) => {
    const building = buildings.find((candidate) => candidate.slotIndex === slot.slotIndex)
    if (!building) {
      return { kind: 'empty_slot', slot }
    }
    const { iconPath, fromLevel } = getBuildingIcon(`bld_${building.type}`, building.level)
    return {
      kind: 'building_slot',
      slot,
      building: toBuildingRow(building),
      presentation: {
        name: building.name,
        iconPath,
        iconScale: buildingIconScale(fromLevel, SHOWCASE_MAX_LEVEL),
      },
    }
  })
}

function toBuildingRow({ type, level, slotIndex }: ShowcaseBuilding): BuildingRow {
  return {
    id: type,
    type,
    level,
    slotIndex,
    status: 'idle',
    upgradeStartedAt: null,
    upgradeFinishAt: null,
    factoryJob: null,
    nextLevel: null,
  }
}

/** A rig waits at its berth, and a freighter at the other once the station has a Trade Dock. */
export function showcaseTraffic({ buildings }: ShowcaseStage): StationTraffic {
  return {
    miningOperations: [],
    miningRigCapacity: 1,
    trips: [],
    freighterCapacity: buildings.some((building) => building.type === 'trade_dock') ? 1 : 0,
  }
}
