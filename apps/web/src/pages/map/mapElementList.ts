import { t } from '@lingui/core/macro'
import type { CanvasElementListItem } from '../../components/CanvasElementList'
import type { MapElement, MapElementRef, MapElementType } from '../../types/app'
import { withMapEntityRenderer } from './panels/entityRenderers'

/** The order of the entries is the order of the groups in the list. */
const GROUP_BY_TYPE: Record<MapElementType, string> = {
  station: t`Stations`,
  hub: t`Trading hubs`,
  cycler: t`Aldrin Cycler`,
  asteroid: t`Asteroids`,
}

const TYPE_ORDER = Object.keys(GROUP_BY_TYPE) as MapElementType[]

/** Unique on the map. */
export function mapElementKey(ref: MapElementRef): string {
  return `${ref.type}:${ref.id}`
}

export function mapElementRef(element: MapElement): MapElementRef {
  return { type: element.type, id: element.data.id }
}

/**
 * Two asteroids that are not scanned have the same name, so an asteroid also gives its position.
 */
export function mapElementListItems(elements: readonly MapElement[]): CanvasElementListItem[] {
  return TYPE_ORDER.flatMap((type) =>
    elements
      .filter((element) => element.type === type)
      .map((element) => ({
        key: mapElementKey(mapElementRef(element)),
        label: listLabel(element),
        group: GROUP_BY_TYPE[type],
      })),
  )
}

function listLabel(element: MapElement): string {
  const name = withMapEntityRenderer(element, (renderer, data) => renderer.getLabel(data))
  if (element.type === 'station' && element.data.helpRequest !== null) {
    return t`${name}, needs a help crate`
  }
  if (element.type !== 'asteroid') {
    return name
  }
  return t`${name} at ${Math.round(element.data.x)}, ${Math.round(element.data.y)}`
}
