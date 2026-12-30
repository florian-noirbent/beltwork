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
import { asteroidPlace } from './snapshots'
import { expectShellAboveCanvas } from './shell'

/** Between a clicked element and the edge of the canvas. */
const CANVAS_MARGIN_PX = 40

/** An asteroid drifts about one unit a minute. */
const DRIFT_TOLERANCE_UNITS = 3

/** The map zooms out by one step. */
const WHEEL_ZOOM_OUT_DELTA_Y = 100

/** Before the tests give up on showing an element. */
const MAX_ZOOM_OUT_STEPS = 20

/**
 * The map page (`/map`). The tests follow the page's camera with its own functions (`mapCamera.ts`
 * of the web app), to click an element where the page draws it.
 */
export class MapScreen {
  /** Also holds the panel of the selected element. */
  readonly scene: Locator

  constructor(private readonly page: Page) {
    this.scene = page.getByRole('region', { name: 'Map page canvas' })
  }

  /**
   * Loads the map, zooms out around the canvas centre until the asteroid is on the canvas, and
   * clicks it.
   */
  async selectAsteroid(
    asteroid: MapSnapshotResponse['asteroids'][number],
    station: MapPoint,
    worldBounds: MapSnapshotResponse['world_bounds'],
    scanArea: MapSnapshotResponse['scan_area'],
  ): Promise<Locator> {
    await this.page.goto('/map')
    // The main canvas; the ambient layer under it is hidden from assistive technology.
    const canvas = this.scene.locator('canvas:not([aria-hidden="true"])')
    await expect(canvas).toBeVisible()
    // The first view needs the station snapshot, which fills the status bar, and the elements the
    // map snapshot, which fills the keyboard list (out of sight).
    await expect(this.page.getByRole('region', { name: 'Station constraints' })).toBeVisible()
    await expect(this.scene.locator('summary')).toHaveText(/^Map elements \([1-9]\d*\)$/)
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
    const place = asteroidPlace(asteroid, worldBounds)
    const onCanvas = (view: MapView): MapPoint => ({
      x: view.offset.x + place.x * view.scale,
      y: view.offset.y + place.y * view.scale,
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
        throw new Error(`asteroid at (${place.x}, ${place.y}) still off the canvas`)
      }
      await this.page.mouse.wheel(0, WHEEL_ZOOM_OUT_DELTA_Y)
      view = clamped(zoomMapViewAt(view, centre, WHEEL_ZOOM_OUT_DELTA_Y))
      await expect(canvas).toHaveAttribute('data-zoom-percent', (view.scale * 100).toFixed(0))
    }

    const target = onCanvas(view)
    await this.page.mouse.click(box.x + target.x, box.y + target.y)
    await this.expectPlace(place)
    return this.scene
  }

  /** The asteroid may have drifted a little since the test placed it. */
  private async expectPlace(place: MapPoint): Promise<void> {
    const text = await this.scene.getByText(/^X: -?\d+ \| Y: -?\d+$/).innerText()
    const [x = NaN, y = NaN] = [...text.matchAll(/-?\d+/g)].map(Number)
    expect(Math.abs(x - place.x)).toBeLessThanOrEqual(DRIFT_TOLERANCE_UNITS)
    expect(Math.abs(y - place.y)).toBeLessThanOrEqual(DRIFT_TOLERANCE_UNITS)
  }
}
