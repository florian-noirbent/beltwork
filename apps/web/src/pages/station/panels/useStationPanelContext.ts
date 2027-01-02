import { t } from '@lingui/core/macro'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiErrorCodeOf } from '../../../api/errors'
import { useStation } from '../../../features/station/useStation'
import type { ProductionOrder } from '../../../types/app'
import {
  constructionErrorMessage,
  isConstructionRefusal,
  type ConstructionCommand,
} from './construction/constructionErrors'
import type { StationPanelContext } from './types'

type StationPanelContextOptions = {
  onBuilt?: (slotIndex: number) => void
}

/**
 * What the station panels read and do, for the station page and for the storage panel that the
 * shell opens over any page. Each use keeps its own error of the last action.
 */
export function useStationPanelContext({ onBuilt }: StationPanelContextOptions = {}): {
  panelContext: Omit<StationPanelContext, 'missingBuildingType'>
  clearActionError: () => void
  /** Not a panel's: the station page moves buildings on the scene (`useBuildingSwap`). */
  moveBuilding: (buildingId: string, slotIndex: number) => Promise<void>
} {
  const navigate = useNavigate()
  const {
    inventory,
    buildings,
    buildableBuildings,
    miningRigCapacity,
    activeMiningOperations,
    constructionQueue,
    miningQueue,
    stationStatus,
    buildBuildingInSlot,
    upgradeBuildingById,
    cancelConstructionById,
    moveBuildingToSlot,
    cancelWaitingBuildById,
    cancelWaitingTripById,
    discardInventoryGoods,
    startProductionInBuilding,
    stopProductionInBuilding,
    recallMiningOperationById,
    refreshStationSnapshot,
    isStationActionPending,
  } = useStation()
  const [actionError, setActionError] = useState<string | null>(null)

  /**
   * A refusal carries only its code, so the snapshot is reloaded for the panel to show the current
   * cost, prerequisites, queue and slots.
   */
  async function reportConstructionFailure(command: ConstructionCommand, error: unknown) {
    setActionError(constructionErrorMessage(command, error))
    if (!isConstructionRefusal(error)) {
      return
    }

    try {
      await refreshStationSnapshot()
    } catch {
      // The message stays; the next refresh brings the snapshot up to date.
    }
  }

  async function handleBuildBuilding(slotIndex: number, buildingType: string, queue: boolean) {
    try {
      setActionError(null)
      await buildBuildingInSlot(slotIndex, buildingType, queue)
      onBuilt?.(slotIndex)
    } catch (error) {
      await reportConstructionFailure('build', error)
    }
  }

  async function handleUpgradeBuilding(buildingId: string, queue: boolean) {
    try {
      setActionError(null)
      await upgradeBuildingById(buildingId, queue)
    } catch (error) {
      await reportConstructionFailure('upgrade', error)
    }
  }

  /**
   * The panel stays open: a cancelled construction leaves an empty slot, so the panel becomes
   * the empty slot's.
   */
  async function handleCancelConstruction(buildingId: string) {
    try {
      setActionError(null)
      await cancelConstructionById(buildingId)
    } catch (error) {
      await reportConstructionFailure('cancel', error)
    }
  }

  async function moveBuilding(buildingId: string, slotIndex: number) {
    try {
      setActionError(null)
      await moveBuildingToSlot(buildingId, slotIndex)
    } catch (error) {
      await reportConstructionFailure('move', error)
    }
  }

  async function handleCancelWaitingBuild(jobId: string) {
    try {
      setActionError(null)
      await cancelWaitingBuildById(jobId)
    } catch (error) {
      await reportConstructionFailure('cancel', error)
    }
  }

  /** A refusal means the station holds none any more, so the snapshot is reloaded. */
  async function handleDiscardGoods(resourceKey: string, amount: number) {
    try {
      setActionError(null)
      await discardInventoryGoods(resourceKey, amount)
    } catch (error) {
      if (apiErrorCodeOf(error) !== 'insufficient_inventory') {
        setActionError(t`Discard failed. Please try again.`)
        return
      }
      setActionError(t`The station no longer holds these goods.`)
      try {
        await refreshStationSnapshot()
      } catch {
        // The message stays; the next refresh brings the snapshot up to date.
      }
    }
  }

  async function handleStartProduction(buildingId: string, order: ProductionOrder) {
    try {
      setActionError(null)
      await startProductionInBuilding(buildingId, order)
    } catch {
      setActionError(t`Production start failed. Please try again.`)
    }
  }

  async function handleStopProduction(buildingId: string) {
    try {
      setActionError(null)
      await stopProductionInBuilding(buildingId)
    } catch {
      setActionError(t`Production stop failed. Please try again.`)
    }
  }

  async function handleRecallMiningOperation(operationId: string) {
    try {
      setActionError(null)
      await recallMiningOperationById(operationId)
    } catch {
      setActionError(t`Recall failed. Please try again.`)
    }
  }

  async function handleCancelWaitingTrip(tripId: string) {
    try {
      setActionError(null)
      await cancelWaitingTripById(tripId)
    } catch {
      setActionError(t`Cancel failed. Please try again.`)
    }
  }

  return {
    panelContext: {
      inventory,
      buildings,
      buildableBuildings,
      miningRigCapacity,
      activeMiningOperations,
      constructionQueue,
      miningQueue,
      stationStatus,
      isActionPending: isStationActionPending,
      actionError,
      onBuildBuilding: handleBuildBuilding,
      onUpgradeBuilding: handleUpgradeBuilding,
      onCancelConstruction: handleCancelConstruction,
      onCancelWaitingBuild: handleCancelWaitingBuild,
      onCancelWaitingTrip: handleCancelWaitingTrip,
      onDiscardGoods: handleDiscardGoods,
      onStartProduction: handleStartProduction,
      onStopProduction: handleStopProduction,
      onRecallMiningOperation: handleRecallMiningOperation,
      onGoToMap: () => navigate('/map'),
    },
    clearActionError: () => setActionError(null),
    moveBuilding,
  }
}
