import type { MapSnapshotResponse } from '@beltwork/contracts'
import { expect, type Locator, type Page } from '@playwright/test'
import {
  clampMapCameraOffset,
  initialMapView,
  zoomMapViewAt,
  type MapPoint,
  type MapView,
  type WorldBounds,
} from '../../apps/web/src/pages/map/render/mapCamera'
import { expectShellAboveCanvas } from './shell'

/** Pixels kept between a clicked element and the edge of the canvas. */
const CANVAS_MARGIN_PX = 40

/** A wheel step away from the reader: the map zooms out by one step. */
const WHEEL_ZOOM_OUT_DELTA_Y = 100

/** Wheel steps the tests may take before they give up on showing an element. */
const MAX_ZOOM_OUT_STEPS = 20

/**
 * The map page (`/map`): a canvas of the belt and the panel of the selected element. To click an
 * element where the page draws it, the tests follow the page's camera with its own functions
 * (`mapCamera.ts` of the web app): the first view centred on the player's station, then the zoom
 * steps of the wheel, each clamped to the world as the page does.
 */
export class MapScreen {
  /** The canvas section, which also holds the panel of the selected element. */
  readonly scene: Locator

  constructor(private readonly page: Page) {
    this.scene = page.getByRole('region', { name: 'Map page canvas' })
  }

  /**
   * Loads the map, checks that the canvas leaves the shell's credits and status bar visible above
   * it, zooms out around the canvas centre until the asteroid is on the canvas, and clicks it.
   *
   * @param asteroid The asteroid, from `GET /v1/map`.
   * @param station Position of the player's station, where the page's first view is centred.
   * @param worldBounds `world_bounds` of `GET /v1/map`.
   * @param scanArea `scan_area` of `GET /v1/map`, which the first view frames.
   * @returns The asteroid's panel.
   */
  async selectAsteroid(
    asteroid: MapPoint,
    station: MapPoint,
    worldBounds: MapSnapshotResponse['world_bounds'],
    scanArea: MapSnapshotResponse['scan_area'],
  ): Promise<Locator> {
    await this.page.goto('/map')
    // The main canvas; the ambient layer under it is hidden from assistive technology.
    const canvas = this.scene.locator('canvas:not([aria-hidden="true"])')
    await expect(canvas).toBeVisible()
    // The first view needs the station snapshot, which fills the status bar, and the elements the
    // map snapshot, which fills the entity count.
    await expect(this.page.getByRole('region', { name: 'Station constraints' })).toBeVisible()
    await expect(this.scene.getByText(/^Entities: [1-9]/)).toBeVisible()
    await expectShellAboveCanvas(this.page, canvas)
    const box = await canvas.boundingBox()
    if (box === null) {
      throw new Error('the map canvas is not displayed')
    }

    const bounds: WorldBounds = {
      minX: worldBounds.min_x,
      maxX: worldBounds.max_x,
      minY: worldBounds.min_y,
      maxY: worldBounds.max_y,
    }
    const clamped = (view: MapView): MapView => ({
      scale: view.scale,
      offset: clampMapCameraOffset(
        view.offset.x,
        view.offset.y,
        view.scale,
        box.width,
        box.height,
        bounds,
      ),
    })
    const onCanvas = (view: MapView): MapPoint => ({
      x: view.offset.x + asteroid.x * view.scale,
      y: view.offset.y + asteroid.y * view.scale,
    })
    const isInside = (point: MapPoint) =>
      point.x >= CANVAS_MARGIN_PX &&
      point.x <= box.width - CANVAS_MARGIN_PX &&
      point.y >= CANVAS_MARGIN_PX &&
      point.y <= box.height - CANVAS_MARGIN_PX

    let view = clamped(initialMapView(box, station, scanArea?.range_units ?? null))
    const centre = { x: box.width / 2, y: box.height / 2 }
    await this.page.mouse.move(box.x + centre.x, box.y + centre.y)
    for (let step = 0; !isInside(onCanvas(view)); step += 1) {
      if (step === MAX_ZOOM_OUT_STEPS) {
        throw new Error(`asteroid at (${asteroid.x}, ${asteroid.y}) still off the canvas`)
      }
      await this.page.mouse.wheel(0, WHEEL_ZOOM_OUT_DELTA_Y)
      view = clamped(zoomMapViewAt(view, centre, WHEEL_ZOOM_OUT_DELTA_Y))
      await expect(this.scene.getByText(`Zoom: ${(view.scale * 100).toFixed(0)}%`)).toBeVisible()
    }

    const target = onCanvas(view)
    await this.page.mouse.click(box.x + target.x, box.y + target.y)
    await expect(this.scene.getByText(`X: ${asteroid.x} | Y: ${asteroid.y}`)).toBeVisible()
    return this.scene
  }
}
