import { describe, expect, it } from 'vitest'
import { getImagePath } from './imagePath'

describe('getImagePath', () => {
  it('adds the version of the image, so a changed image has a new address', () => {
    expect(getImagePath('station/platform', { 'station/platform': '0a1b2c3d4e' })).toBe(
      '/img/station/platform.webp?v=0a1b2c3d4e',
    )
  })

  it('leaves the address of an image without a version plain', () => {
    expect(getImagePath('station/platform', {})).toBe('/img/station/platform.webp')
  })
})
