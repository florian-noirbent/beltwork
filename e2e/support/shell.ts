import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Checks that the shell's credits and station status bar lie above a canvas page's canvas, so the
 * canvas covers neither. A real browser lays the page out here: the web app's own tests run in
 * jsdom, which has no layout, and check only the order and the classes the layout follows from.
 *
 * @param page The page, which shows the station or the map.
 * @param canvas The canvas of the page.
 */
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
