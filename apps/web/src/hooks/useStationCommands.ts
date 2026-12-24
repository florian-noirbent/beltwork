import { useMemo, useState } from 'react'
import {
  cancelStationConstruction,
  createStationBuilding,
  discardGoods,
  recallMiningOperation,
  startMiningOperation,
  startProduction,
  stopProduction,
  upgradeStationBuilding,
} from '../features/station/api'
import type { ProductionOrder, StationSnapshot } from '../types/app'

/**
 * The commands of the station. Each one hands the snapshot it answers to `onSnapshot`; a failure
 * propagates to the caller, which shows it.
 *
 * @param onSnapshot A stable callback: the commands change when it does.
 */
export function useStationCommands(onSnapshot: (snapshot: StationSnapshot) => void) {
  const [isStationActionPending, setIsStationActionPending] = useState(false)

  const commands = useMemo(() => {
    async function run(command: Promise<StationSnapshot>) {
      setIsStationActionPending(true)
      try {
        onSnapshot(await command)
      } finally {
        setIsStationActionPending(false)
      }
    }

    return {
      buildBuildingInSlot: (slotIndex: number, buildingType: string) =>
        run(createStationBuilding(buildingType, slotIndex)),
      upgradeBuildingById: (buildingId: string) => run(upgradeStationBuilding(buildingId)),
      cancelConstructionById: (buildingId: string) => run(cancelStationConstruction(buildingId)),
      discardInventoryGoods: (resourceKey: string, amount: number) =>
        run(discardGoods(resourceKey, amount)),
      startProductionInBuilding: (buildingId: string, order: ProductionOrder) =>
        run(startProduction(buildingId, order)),
      stopProductionInBuilding: (buildingId: string) => run(stopProduction(buildingId)),
      deployMiningRigToAsteroid: (asteroidId: string) => run(startMiningOperation(asteroidId)),
      recallMiningOperationById: (operationId: string) => run(recallMiningOperation(operationId)),
    }
  }, [onSnapshot])

  return { ...commands, isStationActionPending }
}
