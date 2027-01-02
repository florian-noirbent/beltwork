import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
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
  getLabel: (data) => t`Empty slot #${data.slotIndex}`,
  getTooltip: (data) => (
    <>
      <p className="m-0 font-semibold text-sky-100">
        <Trans>Slot #{data.slotIndex}</Trans>
      </p>
      <p className="m-0">
        <Trans>Empty</Trans>
      </p>
    </>
  ),
  renderPanel: ({ data, context }) => (
    <EmptySlotPanel data={{ slotIndex: data.slotIndex }} context={context} />
  ),
}

const buildingSlotRenderer: StationEntityRenderer<BuildingSlotRendererData> = {
  kind: 'building_slot',
  getLabel: (data) => t`${data.buildingName} (L${data.level})`,
  getTooltip: (data) => (
    <>
      <p className="m-0 font-semibold text-sky-100">{data.buildingName}</p>
      <p className="m-0">
        {data.status === 'constructing' ? t`Under construction` : t`Level ${data.level}`}
      </p>
    </>
  ),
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

/** Pairing the renderer and the data here keeps their types matched for every slot kind. */
export const withStationEntityRenderer: WithStationEntityRenderer = (entity, visit) => {
  if (entity.kind === 'empty_slot') {
    return visit(emptySlotRenderer, toEmptySlotRendererData(entity))
  }

  return visit(buildingSlotRenderer, toBuildingSlotRendererData(entity))
}
