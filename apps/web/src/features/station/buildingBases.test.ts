import { describe, expect, it } from 'vitest'
import { getBuildingBase } from './buildingBases'
import measuredBases from './buildingBases.json'

describe('getBuildingBase', () => {
  it('reads the base measured on the image of the path', () => {
    expect(getBuildingBase('/img/icons/buildings/bld_refinery_lv5.webp')).toEqual(
      measuredBases.bld_refinery_lv5,
    )
  })

  it('ignores the version in the address of an image', () => {
    expect(getBuildingBase('/img/icons/buildings/bld_refinery_lv5.webp?v=0a1b2c3d4e')).toEqual(
      measuredBases.bld_refinery_lv5,
    )
  })

  it('has a usual base for an image that was not measured', () => {
    const base = getBuildingBase('/img/icons/buildings/bld_unknown.webp')

    expect(base.right).toBeGreaterThan(base.left)
    expect(base.flatten).toBeGreaterThan(0)
  })

  it('is measured for every building image (npm run assets:measure)', () => {
    // Only the file names: the images are not loaded.
    const files = Object.keys(
      import.meta.glob('../../../public/assets/icons/buildings/bld_*.png', { query: '?url' }),
    )
    const images = files.map((file) => file.replace(/^.*\/|\.png$/g, ''))

    expect(Object.keys(measuredBases).sort()).toEqual(images.sort())
  })
})
