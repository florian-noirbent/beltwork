import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

/**
 * Draws the icon and the splash image of both apps from the game's own art, and writes them into the
 * two native projects. Run it after changing the art or this file, and commit what it writes.
 */

const mobile = dirname(dirname(fileURLToPath(import.meta.url)))
const ASTEROID = join(mobile, '../web/public/assets/icons/asteroids/ast_conductor_veined_v2.png')
const ANDROID_RES = join(mobile, 'android/app/src/main/res')
const IOS_ASSETS = join(mobile, 'ios/App/App/Assets.xcassets')

/** Android's densities, as pixels per dp. */
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

/** Drawn on a square of 1024. The belt behind the asteroid is a tilted ring of dust. */
const BACKDROP = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
  <defs>
    <radialGradient id="sky" cx="0.5" cy="0.46" r="0.72">
      <stop offset="0" stop-color="#1f5a86"/>
      <stop offset="0.5" stop-color="#0f2a49"/>
      <stop offset="1" stop-color="#060a13"/>
    </radialGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#sky)"/>
  <g transform="rotate(-24 512 512)" fill="none" stroke="#7dd3fc">
    <ellipse cx="512" cy="512" rx="640" ry="190" stroke-width="26" stroke-opacity="0.32"/>
    <ellipse cx="512" cy="512" rx="560" ry="150" stroke-width="10" stroke-opacity="0.5"/>
  </g>
  <g fill="#e0f2fe">
    <circle cx="205" cy="215" r="9"/><circle cx="800" cy="790" r="8"/>
    <circle cx="330" cy="120" r="6"/><circle cx="700" cy="905" r="6"/>
    <circle cx="150" cy="420" r="6" fill-opacity="0.7"/><circle cx="880" cy="600" r="6" fill-opacity="0.7"/>
  </g>
</svg>`

/** The asteroid without the empty border of its file, centred on a transparent square. */
async function asteroid(size, share) {
  const inner = Math.round(size * share)
  const art = await sharp(ASTEROID)
    .trim()
    .resize(inner, inner, { fit: 'contain', background: '#0000' })
    .toBuffer()
  return sharp({ create: { width: size, height: size, channels: 4, background: '#0000' } })
    .composite([{ input: art }])
    .png()
    .toBuffer()
}

/** The full square icon, on which each system cuts its own corners. */
async function squareIcon(size) {
  return sharp(Buffer.from(BACKDROP))
    .composite([{ input: await asteroid(1024, 0.7) }])
    .png()
    .toBuffer()
    .then((icon) => sharp(icon).resize(size, size).removeAlpha().png().toBuffer())
}

async function write(file, image) {
  await mkdir(dirname(file), { recursive: true })
  await sharp(image).png({ compressionLevel: 9, palette: false }).toFile(file)
}

/** For the launchers that take a finished image, which is not masked. */
async function maskedIcon(size, radius) {
  const mask = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}"/></svg>`
  return sharp(await squareIcon(size))
    .ensureAlpha()
    .composite([{ input: Buffer.from(mask), blend: 'dest-in' }])
    .png()
    .toBuffer()
}

for (const [density, scale] of Object.entries(DENSITIES)) {
  const directory = join(ANDROID_RES, `mipmap-${density}`)
  const launcher = 48 * scale
  await write(join(directory, 'ic_launcher.png'), await maskedIcon(launcher, launcher * 0.2))
  await write(join(directory, 'ic_launcher_round.png'), await maskedIcon(launcher, launcher / 2))
  // An adaptive icon is 108 dp wide, and every launcher shows at least its middle 66 dp.
  const layer = 108 * scale
  await write(join(directory, 'ic_launcher_foreground.png'), await asteroid(layer, 0.5))
  await write(
    join(directory, 'ic_launcher_background.png'),
    await sharp(Buffer.from(BACKDROP)).resize(layer, layer).removeAlpha().png().toBuffer(),
  )
}

// Android's splash icon is 288 dp wide and cut to a circle of 192 dp.
await write(join(ANDROID_RES, 'drawable-xxhdpi/splash_icon.png'), await asteroid(864, 0.5))

await write(join(IOS_ASSETS, 'AppIcon.appiconset/AppIcon-512@2x.png'), await squareIcon(1024))
for (const scale of [2, 3]) {
  await write(
    join(IOS_ASSETS, `Splash.imageset/splash@${scale}x.png`),
    await asteroid(160 * scale, 1),
  )
}
