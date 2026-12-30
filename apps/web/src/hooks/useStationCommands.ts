import { useMemo, useState } from 'react'
import {
  cancelStationConstruction,
  cancelWaitingBuild,
  cancelWaitingTrip,
  createStationBuilding,
  discardGoods,
  setStationCourse,
  moveStationBuilding,
  recallMiningOperation,
  startMiningOperation,
  startProduction,
  stopProduction,
  upgradeStationBuilding,
} from '../features/station/api'
import { trackAction } from '../features/effects/actionFeedback'
import { announceMoment, type GameMoment } from '../features/effects/gameMoments'
import type { MapCoordinates, ProductionOrder, StationSnapshot } from '../types/app'

/**
 * The commands of the station. Each one hands the snapshot it answers to `onSnapshot`; a failure
 * propagates to the caller, which shows it.
 *
 * @param onSnapshot A stable callback: the commands change when it does.
 */
export function useStationCommands(onSnapshot: (snapshot: StationSnapshot) => void) {
  const [isStationActionPending, setIsStationActionPending] = useState(false)

  const commands = useMemo(() => {
    async function run(command: Promise<StationSnapshot>, moment?: GameMoment) {
      setIsStationActionPending(true)
      try {
        onSnapshot(await trackAction(command, moment))
      } finally {
        setIsStationActionPending(false)
      }
    }

    /** Dropping the station is no press, so nothing shows where the pointer pressed last. */
    async function setCourse(target: MapCoordinates) {
      setIsStationActionPending(true)
      try {
        onSnapshot(await setStationCourse(target))
        announceMoment('course.set')
      } catch (error) {
        announceMoment('action.refused')
        throw error
      } finally {
        setIsStationActionPending(false)
      }
    }

    return {
      setCourse,
      buildBuildingInSlot: (slotIndex: number, buildingType: string, queue: boolean) =>
        run(createStationBuilding(buildingType, slotIndex, queue), 'build.ordered'),
      upgradeBuildingById: (buildingId: string, queue: boolean) =>
        run(upgradeStationBuilding(buildingId, queue), 'build.ordered'),
      cancelConstructionById: (buildingId: string) => run(cancelStationConstruction(buildingId)),
      moveBuildingToSlot: (buildingId: string, slotIndex: number) =>
        run(moveStationBuilding(buildingId, slotIndex)),
      cancelWaitingBuildById: (jobId: string) => run(cancelWaitingBuild(jobId)),
      discardInventoryGoods: (resourceKey: string, amount: number) =>
        run(discardGoods(resourceKey, amount)),
      startProductionInBuilding: (buildingId: string, order: ProductionOrder) =>
        run(startProduction(buildingId, order)),
      stopProductionInBuilding: (buildingId: string) => run(stopProduction(buildingId)),
      deployMiningRigToAsteroid: (asteroidId: string, queue: boolean) =>
        run(startMiningOperation(asteroidId, queue), queue ? undefined : 'rig.launched'),
      cancelWaitingTripById: (tripId: string) => run(cancelWaitingTrip(tripId)),
      recallMiningOperationById: (operationId: string) => run(recallMiningOperation(operationId)),
    }
  }, [onSnapshot])

  return { ...commands, isStationActionPending }
}
