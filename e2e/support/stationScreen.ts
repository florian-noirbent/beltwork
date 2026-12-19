import { expect, type Locator, type Page } from '@playwright/test'
import {
  getCoveringView,
  stationImageSize,
  stationSlotLayout,
} from '../../apps/web/src/pages/station/slotLayout'
import { expectShellAboveCanvas } from './shell'

/**
 * How far above a slot's centre the tests click, in station image pixels. The page selects the
 * slot whose hit circle (radius half the slot's smaller side) is nearest: an empty slot's circle is
 * centred on the slot, a building's 30 % of the slot's height higher. This point lies well inside
 * both, so one click selects a slot whether it holds a building or not.
 */
const SLOT_CLICK_RAISE = 24

/**
 * The station page (`/station`): a canvas of building slots and the panel of the selected slot.
 * The tests click a slot where the page draws it, from the page's own layout and first view
 * (`slotLayout.ts` of the web app).
 */
export class StationScreen {
  /** The canvas section, which also holds the panel of the selected slot. */
  readonly scene: Locator

  constructor(private readonly page: Page) {
    this.scene = page.getByRole('region', { name: 'Station page canvas' })
  }

  /**
   * Loads the page, so it shows the station as the API has it now, waits for the canvas, and
   * checks that the canvas leaves the shell's credits and status bar visible above it.
   */
  async open(): Promise<void> {
    await this.page.goto('/station')
    const canvas = this.scene.locator('canvas:not([aria-hidden="true"])')
    await expect(canvas).toBeVisible()
    await expect(this.page.getByRole('region', { name: 'Station constraints' })).toBeVisible()
    await expectShellAboveCanvas(this.page, canvas)
  }

  /**
   * Clicks a slot on the canvas and waits for its panel.
   *
   * @param slotIndex Slot number, from 1.
   * @param label What the page then shows as selected, such as `Empty slot #5` or `Refinery (L1)`.
   */
  async selectSlot(slotIndex: number, label: string): Promise<void> {
    const slot = stationSlotLayout.find((candidate) => candidate.slotIndex === slotIndex)
    if (slot === undefined) {
      throw new Error(`the station has no slot ${slotIndex}`)
    }
    const box = await this.scene.locator('canvas:not([aria-hidden="true"])').boundingBox()
    if (box === null) {
      throw new Error('the station canvas is not displayed')
    }
    const view = getCoveringView(box, stationImageSize)
    await expect(this.scene.getByText(`Zoom: ${(view.scale * 100).toFixed(0)}%`)).toBeVisible()

    await this.page.mouse.click(
      box.x + view.offset.x + slot.x * view.scale,
      box.y + view.offset.y + (slot.y - SLOT_CLICK_RAISE) * view.scale,
    )
    await expect(this.scene.getByText(`Selected: ${label}`)).toBeVisible()
  }

  /**
   * Builds a building in an empty slot with the button of its card, and waits until the slot
   * shows the construction.
   *
   * @param slotIndex Empty slot to build in.
   * @param buildingName Name of the building, as its card shows it.
   */
  async build(slotIndex: number, buildingName: string): Promise<void> {
    await this.selectSlot(slotIndex, `Empty slot #${slotIndex}`)
    await this.scene
      .getByRole('listitem', { name: buildingName })
      .getByRole('button', { name: 'Build' })
      .click()
    await expect(this.scene.getByText(`Selected: ${buildingName} (L0)`)).toBeVisible()
    await expect(this.scene.getByText('Under construction', { exact: true })).toBeVisible()
  }
}
