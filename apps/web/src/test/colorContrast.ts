import colors from 'tailwindcss/colors'
import themeSource from '../index.css?raw'

/**
 * Colour maths for the palette test (`colorContrast.test.ts`, roadmap item `P8-03`): the WCAG 2
 * contrast ratio of two Tailwind colours, so the test checks the exact values the build emits. A
 * colour the `@theme` block of `index.css` retunes (`--color-slate-900: #111a2c`, or a `var()` of
 * another) is read from there; every other one from the `tailwindcss` package.
 *
 * Tailwind 4 writes its palette in OKLCH. The conversion goes OKLCH to OKLab to linear sRGB (the
 * matrices of Björn Ottosson's OKLab definition), clamped to the sRGB gamut as a browser would
 * show it. Translucent colours are blended in gamma-encoded sRGB, as browsers composite them.
 */

/** A colour as gamma-encoded sRGB channels between 0 and 1. */
export type Rgb = readonly [number, number, number]

/** A Tailwind colour class split into its parts: `text-rose-200/80` is rose, 200, alpha 0.8. */
export type TailwindColor = {
  hue: string
  shade: string
  alpha: number
}

const OKLCH_PATTERN = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/

/**
 * The sRGB value of a Tailwind palette entry.
 *
 * @param color The hue (`slate`), the shade (`800`); the alpha is not applied here.
 * @returns Gamma-encoded sRGB.
 */
export function tailwindRgb({ hue, shade }: Pick<TailwindColor, 'hue' | 'shade'>): Rgb {
  const themed = themeColor(`${hue}-${shade}`)
  if (themed !== null) {
    return themed
  }
  const scale = (colors as unknown as Record<string, Record<string, string> | string>)[hue]
  const value = typeof scale === 'object' ? scale[shade] : undefined
  if (value === undefined) {
    throw new Error(`unknown Tailwind colour ${hue}-${shade}`)
  }
  const match = OKLCH_PATTERN.exec(value)
  if (match === null) {
    throw new Error(`unexpected colour format ${value}`)
  }
  const [lightness, chroma, hueDegrees] = [
    Number(match[1]) / 100,
    Number(match[2]),
    Number(match[3]),
  ]
  return oklchToRgb(lightness, chroma, hueDegrees)
}

const THEME_COLORS = new Map(
  [...themeSource.matchAll(/--color-([a-z]+-\d+):\s*([^;]+);/g)].map((match) => [
    match[1],
    match[2].trim(),
  ]),
)

/**
 * @param name A palette entry such as `slate-900`.
 * @returns Its sRGB value when the theme of `index.css` sets it, following `var()` references;
 *   `null` when the theme leaves it to Tailwind.
 */
function themeColor(name: string): Rgb | null {
  const value = THEME_COLORS.get(name)
  if (value === undefined) {
    return null
  }
  const reference = /^var\(--color-([a-z]+-\d+)\)$/.exec(value)
  if (reference !== null) {
    return themeColor(reference[1])
  }
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value)
  if (hex === null) {
    throw new Error(`unexpected theme colour format ${value}`)
  }
  return [hex[1], hex[2], hex[3]].map((channel) => parseInt(channel, 16) / 255) as unknown as Rgb
}

/**
 * The colour seen when `top`, at `alpha`, is drawn over an opaque `bottom`.
 *
 * @param top The colour drawn.
 * @param alpha Its opacity, between 0 and 1.
 * @param bottom The opaque colour under it.
 * @returns The composited colour.
 */
export function blend(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  const mix = (index: 0 | 1 | 2) => top[index] * alpha + bottom[index] * (1 - alpha)
  return [mix(0), mix(1), mix(2)]
}

/**
 * The WCAG 2 contrast ratio of two opaque colours, from 1 to 21.
 *
 * @param first One colour.
 * @param second The other.
 * @returns The ratio of the lighter relative luminance to the darker one, each plus 0.05.
 */
export function contrastRatio(first: Rgb, second: Rgb): number {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  const lighter = Math.max(firstLuminance, secondLuminance)
  const darker = Math.min(firstLuminance, secondLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * Splits a Tailwind colour utility, such as `text-rose-200/80` or `from-teal-700`, into its
 * colour and alpha.
 *
 * @param utility The class without its variant prefix.
 * @returns The colour, or `null` when the class names no palette colour.
 */
export function parseColorUtility(utility: string): TailwindColor | null {
  const match = /^(?:text|bg|from|to|via)-([a-z]+)-(\d{2,3})(?:\/(\d{1,3}))?$/.exec(utility)
  if (match === null) {
    return null
  }
  const [, hue = '', shade = '', alpha] = match
  return { hue, shade, alpha: alpha === undefined ? 1 : Number(alpha) / 100 }
}

function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2])
}

function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function toGamma(channel: number): number {
  const clamped = Math.min(1, Math.max(0, channel))
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
}

function oklchToRgb(lightness: number, chroma: number, hueDegrees: number): Rgb {
  const radians = (hueDegrees * Math.PI) / 180
  const a = chroma * Math.cos(radians)
  const b = chroma * Math.sin(radians)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]
}
