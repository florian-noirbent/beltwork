import { createPortal } from 'react-dom'
import { findSlotOfBuildingType, useStationEntities } from '../useStationEntities'
import { StationPanel } from './StationPanel'
import { useStationPanelContext } from './useStationPanelContext'

const STORAGE_BUILDING_TYPE = 'storage'

type ShellStoragePanelProps = {
  /** Where the shell shows its panels. `null` before the shell is in the page. */
  container: HTMLElement | null
  isOpen: boolean
  onClose: () => void
}

/**
 * The storage panel of the station, which the storage gauge of the shell opens over the current
 * page. A station without storage gets the construction panel, with the storage first. It stands
 * outside the page, since raising a long page above the shell's bars would draw it over the chat bar.
 */
export function ShellStoragePanel({ container, isOpen, onClose }: ShellStoragePanelProps) {
  const entities = useStationEntities()
  const { panelContext, clearActionError } = useStationPanelContext()
  const { entity, isMissing } = findSlotOfBuildingType(entities, STORAGE_BUILDING_TYPE)

  if (container === null) {
    return null
  }

  return createPortal(
    <StationPanel
      selectedEntity={isOpen ? entity : null}
      context={{ ...panelContext, missingBuildingType: isMissing ? STORAGE_BUILDING_TYPE : null }}
      onClose={() => {
        clearActionError()
        onClose()
      }}
    />,
    container,
  )
}
