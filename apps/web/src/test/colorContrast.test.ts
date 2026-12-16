import { describe, expect, it } from 'vitest'
import {
  blend,
  contrastRatio,
  parseColorUtility,
  tailwindRgb,
  type TailwindColor,
} from './colorContrast'

/**
 * The palette test of roadmap item `P8-03`. jsdom computes no style, so axe cannot check contrast
 * in the component tests (`axe.ts`). This test reads the colour classes of the web sources
 * instead and checks them against WCAG 2 level AA for normal text: a ratio of at least 4.5.
 *
 * - Every text colour must reach it on `slate-800`, the lightest surface text sits on in the app
 *   (the secondary buttons and the building cards, `bg-slate-800/75`). Every other surface is
 *   darker, and every text is light on dark, so a text colour that passes here passes on them.
 * - A class string that sets a background and a text colour together (a primary button, a red
 *   status chip) must reach it between the two, the background composited over `slate-950`, the
 *   page colour. A gradient must reach it at both ends.
 *
 * Classes with a `disabled:` variant are left out: WCAG exempts inactive controls.
 */

const MIN_RATIO = 4.5
const SURFACE = tailwindRgb({ hue: 'slate', shade: '800' })
const PAGE = tailwindRgb({ hue: 'slate', shade: '950' })

const SOURCES = import.meta.glob<string>(
  ['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}', '!/src/test/**'],
  { query: '?raw', import: 'default', eager: true },
)

/** A colour class of a string literal: its utility without the variant, such as `text-rose-200`. */
type ColorClass = { utility: string; color: TailwindColor }

/** The string literals of a source file, where class names live. */
function stringLiterals(source: string): string[] {
  return source.match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? []
}

/**
 * The colour classes of one literal with the given prefixes, with no variant other than `hover:`
 * or `focus:` (a `disabled:` class is skipped, see above).
 */
function colorClasses(literal: string, prefixes: readonly string[]): ColorClass[] {
  return literal.split(/[^\w:/.[\]-]+/).flatMap((token) => {
    const utility = token.replace(/^(?:hover|focus|focus-visible):/, '')
    if (token.startsWith('disabled:') || !prefixes.some((prefix) => utility.startsWith(prefix))) {
      return []
    }
    const color = parseColorUtility(utility)
    return color === null ? [] : [{ utility, color }]
  })
}

function rgbOf({ color }: ColorClass, under: ReturnType<typeof tailwindRgb>) {
  return blend(tailwindRgb(color), color.alpha, under)
}

const literals = Object.entries(SOURCES).flatMap(([file, source]) =>
  stringLiterals(source).map((literal) => ({ file, literal })),
)

describe('colour contrast of the web palette', () => {
  it('reads the sources and their classes', () => {
    expect(Object.keys(SOURCES)).toContain('/src/pages/styles.ts')
    expect(colorClasses("'rounded text-rose-200/80 disabled:text-slate-500'", ['text-'])).toEqual([
      { utility: 'text-rose-200/80', color: { hue: 'rose', shade: '200', alpha: 0.8 } },
    ])
  })

  it('computes the WCAG ratio of known pairs', () => {
    const white = tailwindRgb({ hue: 'slate', shade: '50' })
    expect(contrastRatio([1, 1, 1], [0, 0, 0])).toBeCloseTo(21, 5)
    expect(contrastRatio(white, white)).toBeCloseTo(1, 5)
    // slate-500 on slate-950 falls short of 4.5, which is why the app no longer uses it for text.
    expect(contrastRatio(tailwindRgb({ hue: 'slate', shade: '500' }), PAGE)).toBeLessThan(MIN_RATIO)
    expect(blend([1, 1, 1], 0.5, [0, 0, 0])).toEqual([0.5, 0.5, 0.5])
  })

  it('gives every text colour a ratio of at least 4.5 on the lightest surface', () => {
    const failures = literals.flatMap(({ file, literal }) =>
      colorClasses(literal, ['text-']).flatMap((text) => {
        const ratio = contrastRatio(rgbOf(text, SURFACE), SURFACE)
        return ratio < MIN_RATIO ? [`${file}: ${text.utility} (${ratio.toFixed(2)})`] : []
      }),
    )

    expect([...new Set(failures)]).toEqual([])
  })

  it('gives every text a ratio of at least 4.5 on the background set with it', () => {
    const checked: string[] = []
    const failures = literals.flatMap(({ file, literal }) => {
      const backgrounds = colorClasses(literal, ['bg-', 'from-', 'to-', 'via-'])
      const texts = colorClasses(literal, ['text-'])
      return backgrounds.flatMap((background) => {
        const surface = rgbOf(background, PAGE)
        return texts.flatMap((text) => {
          const ratio = contrastRatio(rgbOf(text, surface), surface)
          checked.push(`${text.utility} on ${background.utility}`)
          return ratio < MIN_RATIO
            ? [`${file}: ${text.utility} on ${background.utility} (${ratio.toFixed(2)})`]
            : []
        })
      })
    })

    // The primary button is one of the pairs checked.
    expect(checked).toContain('text-teal-50 on from-teal-700')
    expect([...new Set(failures)]).toEqual([])
  })
})
