import { describe, expect, it, vi } from 'vitest'
import { loadImage } from './loadImage'

const PATH = '/img/station/platform.webp'

describe('loadImage', () => {
  it('requests an image once and tells every canvas that waits for it', () => {
    const cache = new Map<string, HTMLImageElement>()
    const firstPage = vi.fn()
    const secondPage = vi.fn()

    const image = loadImage(PATH, cache, firstPage)
    expect(loadImage(PATH, cache, firstPage)).toBe(image)
    expect(loadImage(PATH, cache, secondPage)).toBe(image)
    image.dispatchEvent(new Event('load'))

    expect(firstPage).toHaveBeenCalledTimes(1)
    expect(secondPage).toHaveBeenCalledTimes(1)
  })

  it('keeps a loaded image for good', () => {
    vi.useFakeTimers()
    const cache = new Map<string, HTMLImageElement>()
    const image = loadImage(PATH, cache)
    image.dispatchEvent(new Event('load'))

    vi.advanceTimersByTime(24 * 60 * 60 * 1000)

    expect(loadImage(PATH, cache)).toBe(image)
  })

  it('asks for a failed image again, but not at once', () => {
    vi.useFakeTimers()
    const cache = new Map<string, HTMLImageElement>()
    const image = loadImage(PATH, cache)
    image.dispatchEvent(new Event('error'))

    expect(loadImage(PATH, cache)).toBe(image)
    vi.advanceTimersByTime(30_000)
    expect(loadImage(PATH, cache)).not.toBe(image)
  })
})
