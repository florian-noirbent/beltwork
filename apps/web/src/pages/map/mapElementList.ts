import type { CanvasElementListItem } from '../../components/CanvasElementList'
import type { MapElement, MapElementRef, MapElementType } from '../../types/app'
import { withMapEntityRenderer } from './panels/entityRenderers'

/**
 * The heading of each kind of map element in the keyboard list. The order of the entries is the
 * order of the groups in the list.
 */
const GROUP_BY_TYPE: Record<MapElementType, string> = {
  station: 'Stations',
  hub: 'Trading hubs',
  cycler: 'Aldrin Cycler',
  asteroid: 'Asteroids',
}

const TYPE_ORDER = Object.keys(GROUP_BY_TYPE) as MapElementType[]

/**
 * The key of a map element in the keyboard list: its type and its id, which together are unique
 * on the map.
 *
 * @param ref The element, or its reference.
 * @returns The key.
 */
export function mapElementKey(ref: MapElementRef): string {
  return `${ref.type}:${ref.id}`
}

/**
 * The reference of a map element, from the element.
 *
 * @param element The element.
 * @returns Its type and id.
 */
export function mapElementRef(element: MapElement): MapElementRef {
  return { type: element.type, id: element.data.id }
}

/**
 * The items of the keyboard list of the map page (`CanvasElementList`): every element, grouped by
 * kind, named as its tooltip and panel name it. Two asteroids that are not scanned have the same
 * name, so an asteroid also gives its position.
 *
 * @param elements The elements drawn on the map.
 * @returns One item per element, stations first, then hubs, the cycler and the asteroids.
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
  if (element.type !== 'asteroid') {
    return name
  }
  return `${name} at ${Math.round(element.data.x)}, ${Math.round(element.data.y)}`
}
