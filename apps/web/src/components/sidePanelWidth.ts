/** The width of a `SidePanel` in pixels, as in its class name (`w-[min(92vw,380px)]`). */
export function sidePanelWidth(windowWidth: number): number {
  return Math.min(windowWidth * 0.92, 380)
}
