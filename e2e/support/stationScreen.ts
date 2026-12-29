import { expect, type Locator, type Page } from '@playwright/test'
import {
  getFittingView,
  stationImageSize,
  stationSlotLayout,
} from '../../apps/web/src/pages/station/slotLayout'
import { expectShellAboveCanvas } from './shell'

/**
 * The station page (`/station`). The tests click a slot where the page draws it, from the page's
 * own layout (`slotLayout.ts` of the web app).
 */
export class StationScreen {
  /** Also holds the panel of the selected slot. */
  readonly scene: Locator

  constructor(private readonly page: Page) {
    this.scene = page.getByRole('region', { name: 'Station page canvas' })
  }

  /** Loads the page, so it shows the station as the API has it now. */
  async open(): Promise<void> {
    await this.page.goto('/station')
    const canvas = this.scene.locator('canvas:not([aria-hidden="true"])')
    await expect(canvas).toBeVisible()
    await expect(this.page.getByRole('region', { name: 'Station constraints' })).toBeVisible()
    await expectShellAboveCanvas(this.page, canvas)
  }

  async selectSlot(slotIndex: number, label: string): Promise<void> {
    const slot = stationSlotLayout.find((candidate) => candidate.slotIndex === slotIndex)
    if (slot === undefined) {
      throw new Error(`the station has no slot ${slotIndex}`)
    }
    const canvas = this.scene.locator('canvas:not([aria-hidden="true"])')
    const box = await canvas.boundingBox()
    if (box === null) {
      throw new Error('the station canvas is not displayed')
    }
    const view = getFittingView(box, stationImageSize)
    await expect(canvas).toHaveAttribute('data-zoom-percent', (view.scale * 100).toFixed(0))

    await this.page.mouse.click(
      box.x + view.offset.x + slot.x * view.scale,
      box.y + view.offset.y + slot.y * view.scale,
    )
    await expect(this.scene.getByText(`Selected: ${label}`)).toBeVisible()
  }

  /** From the storage panel. */
  async discard(resourceName: string, units: number): Promise<void> {
    await this.page.getByRole('button', { name: 'Open the storage' }).click()
    await this.page.getByRole('button', { name: `Discard ${resourceName}` }).click()
    const form = this.page.getByRole('form', { name: `Discard ${resourceName}` })
    await form.getByLabel('Units to discard').fill(String(units))
    const answer = this.page.waitForResponse((response) =>
      response.url().endsWith('/v1/station/inventory/discard'),
    )
    await form.getByRole('button', { name: /^Discard/ }).click()
    expect((await answer).ok()).toBe(true)
  }

  /** Waits until the slot shows the construction. */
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
