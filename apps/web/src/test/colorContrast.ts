import colors from 'tailwindcss/colors'
import themeSource from '../index.css?raw'

/**
 * Colour maths for the palette test: the WCAG 2 contrast ratio of two Tailwind colours. A colour
 * that `index.css` retunes is read from there, every other one from the `tailwindcss` package.
 *
 * Tailwind 4 writes its palette in OKLCH, converted here to linear sRGB (the matrices of Björn
 * Ottosson's OKLab definition) and clamped to the gamut. Translucent colours are blended in
 * gamma-encoded sRGB, as browsers composite them.
 */

/** Gamma-encoded sRGB channels between 0 and 1. */
type Rgb = readonly [number, number, number]

/** `text-rose-200/80` is rose, 200, alpha 0.8. */
export type TailwindColor = {
  hue: string
  shade: string
  alpha: number
}

const OKLCH_PATTERN = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/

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

/** `null` when the theme leaves the colour to Tailwind. Follows `var` references. */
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

/** The colour seen when `top` is drawn over an opaque `bottom`. */
export function blend(top: Rgb, alpha: number, bottom: Rgb): Rgb {
  const mix = (index: 0 | 1 | 2) => top[index] * alpha + bottom[index] * (1 - alpha)
  return [mix(0), mix(1), mix(2)]
}

/** The WCAG 2 contrast ratio of two opaque colours, from 1 to 21. */
export function contrastRatio(first: Rgb, second: Rgb): number {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  const lighter = Math.max(firstLuminance, secondLuminance)
  const darker = Math.min(firstLuminance, secondLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

/** Such as `text-rose-200/80` or `from-teal-700`. */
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
