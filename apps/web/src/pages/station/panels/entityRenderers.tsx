import { EmptySlotPanel } from './EmptySlotPanel'
import { renderBuildingPanel } from './buildingPanels'
import {
  toBuildingSlotRendererData,
  toEmptySlotRendererData,
  type BuildingSlotRendererData,
  type EmptySlotRendererData,
} from './toStationRendererData'
import type { StationEntityRenderer, WithStationEntityRenderer } from './types'

const emptySlotRenderer: StationEntityRenderer<EmptySlotRendererData> = {
  kind: 'empty_slot',
  getLabel: (data) => `Empty slot #${data.slotIndex}`,
  getTooltip: (data) => (
    <>
      <p className="m-0 font-semibold text-sky-100">Slot #{data.slotIndex}</p>
      <p className="m-0">Empty</p>
    </>
  ),
  getHitRadius: (data) => Math.min(data.width, data.height) * 0.5,
  renderPanel: ({ data, context }) => (
    <EmptySlotPanel data={{ slotIndex: data.slotIndex }} context={context} />
  ),
}

const buildingSlotRenderer: StationEntityRenderer<BuildingSlotRendererData> = {
  kind: 'building_slot',
  getLabel: (data) => `${data.buildingName} (L${data.level})`,
  getTooltip: (data) => (
    <>
      <p className="m-0 font-semibold text-sky-100">{data.buildingName}</p>
      <p className="m-0">Slot #{data.slotIndex}</p>
      <p className="m-0">
        {data.status === 'constructing' ? 'Under construction' : `Level ${data.level}`}
      </p>
    </>
  ),
  getHitRadius: (data) => Math.min(data.width, data.height) * 0.5,
  renderPanel: ({ data, context }) =>
    renderBuildingPanel({
      data: {
        buildingId: data.buildingId,
        buildingType: data.buildingType,
        buildingName: data.buildingName,
        slotIndex: data.slotIndex,
        level: data.level,
        status: data.status,
        factoryJob: data.factoryJob,
        upgradeStartedAt: data.upgradeStartedAt,
        upgradeFinishAt: data.upgradeFinishAt,
        nextLevel: data.nextLevel,
      },
      context,
    }),
}

/**
 * Resolves the renderer for a station slot and passes it, with the renderer data derived from the
 * slot, to `visit`. Pairing them here keeps renderer and data types matched for every slot kind.
 *
 * @param entity Station slot to render.
 * @param visit Callback that uses the renderer with its data.
 * @returns Whatever `visit` returns.
 */
export const withStationEntityRenderer: WithStationEntityRenderer = (entity, visit) => {
  if (entity.kind === 'empty_slot') {
    return visit(emptySlotRenderer, toEmptySlotRendererData(entity))
  }

  return visit(buildingSlotRenderer, toBuildingSlotRendererData(entity))
}
