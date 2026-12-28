import { describe, expect, it } from 'vitest'
import { addImageVersions } from './optimizedImages'

describe('addImageVersions', () => {
  it('versions the images of a stylesheet that have one', () => {
    const css = "a { background: url('/img/page/bg_login.webp'), url('/img/page/unknown.webp') }"

    expect(addImageVersions(css, { 'page/bg_login': '0a1b2c3d4e' })).toBe(
      "a { background: url('/img/page/bg_login.webp?v=0a1b2c3d4e'), url('/img/page/unknown.webp') }",
    )
  })
})
