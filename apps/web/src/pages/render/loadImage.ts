type ImageCache = Map<string, HTMLImageElement>

/**
 * The images every canvas shares. It outlives the pages, so a page the player comes back to draws
 * its art at once.
 */
export const sharedImages: ImageCache = new Map()

/** How long a failed image is left alone before it is asked for again. */
const RETRY_AFTER_MS = 30_000

const failedAtMs = new WeakMap<HTMLImageElement, number>()

/** The callbacks of the images still loading. */
const waiting = new WeakMap<HTMLImageElement, Set<() => void>>()

/**
 * Safe to call on every frame: an image is requested once.
 *
 * @param onReady Called once the image is loaded or has failed. Pass the same function on every
 *   call, so it is called once. A canvas that redraws all the time needs none.
 */
export function loadImage(path: string, cache: ImageCache, onReady?: () => void): HTMLImageElement {
  const existing = cache.get(path)
  const image = existing && !isDueForRetry(existing) ? existing : requestImage(path, cache)
  if (onReady) {
    waiting.get(image)?.add(onReady)
  }
  return image
}

function isDueForRetry(image: HTMLImageElement): boolean {
  const failedAt = failedAtMs.get(image)
  return failedAt !== undefined && Date.now() - failedAt >= RETRY_AFTER_MS
}

function requestImage(path: string, cache: ImageCache): HTMLImageElement {
  const image = new Image()
  const callbacks = new Set<() => void>()
  const settle = () => {
    waiting.delete(image)
    callbacks.forEach((callback) => callback())
  }
  image.onload = settle
  image.onerror = () => {
    failedAtMs.set(image, Date.now())
    settle()
  }
  waiting.set(image, callbacks)
  image.src = path
  cache.set(path, image)
  return image
}
