import { expect, type Locator, type Page } from '@playwright/test'

/** The web app's own tests run in jsdom, which has no layout. */
export async function expectShellAboveCanvas(page: Page, canvas: Locator): Promise<void> {
  const canvasBox = await canvas.boundingBox()
  if (canvasBox === null) {
    throw new Error('the canvas is not displayed')
  }
  for (const name of ['Credits', 'Station constraints']) {
    const shellBar = page.getByRole('region', { name })
    await expect(shellBar).toBeVisible()
    const barBox = await shellBar.boundingBox()
    if (barBox === null) {
      throw new Error(`the shell's "${name}" region is not displayed`)
    }
    expect(
      barBox.y + barBox.height,
      `the bottom of the shell's "${name}" region is above the canvas`,
    ).toBeLessThanOrEqual(canvasBox.y)
  }
}
