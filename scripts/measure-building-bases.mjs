// Measures where each building image stands: the left, right and bottom ends of its base, and how
// much it must be flattened to lie on the 30 degree grid of the station. The generated art varies
// by a few degrees, and the station scene corrects it with these numbers.
//
// Run it after a building image is added or changed: npm run assets:measure

import { readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceFolder = path.join(root, 'apps/web/public/assets/icons/buildings')
const outputFile = path.join(root, 'apps/web/src/features/station/buildingBases.json')

/** The images are measured at this size: enough for the edges, and quick. */
const SIZE = 1024
const OPAQUE = 128
const GRID_DEGREES = 30

/**
 * The angle of the image's long parallel edges that fall to one side, in degrees. For each angle,
 * the strong edges that run at about that angle are projected across it: at the true angle they
 * pile up in a few sharp lines, which makes the profile the most uneven.
 */
function edgeAngle(edges, sign) {
  let best = { score: -1, degrees: GRID_DEGREES }
  for (let degrees = 20; degrees < 50; degrees += 0.5) {
    const radians = (degrees * sign * Math.PI) / 180
    const normalX = -Math.sin(radians)
    const normalY = Math.cos(radians)
    const profile = new Float64Array(SIZE * 4)
    for (const { x, y, gx, gy, strength } of edges) {
      if (Math.abs(gx * normalX + gy * normalY) > 0.92 * strength) {
        profile[Math.floor(x * normalX + y * normalY + SIZE * 2)] += 1
      }
    }
    let windowSum = 0
    let score = 0
    for (let index = 0; index < profile.length; index += 1) {
      windowSum += (profile[index + 12] ?? 0) - (profile[index - 13] ?? 0)
      score += (profile[index] - windowSum / 25) ** 2
    }
    if (score > best.score) {
      best = { score, degrees }
    }
  }
  return best.degrees
}

async function measure(file) {
  const { data } = await sharp(file)
    .resize(SIZE, SIZE)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  let left = SIZE
  let right = 0
  let bottom = 0
  const gray = new Float32Array(SIZE * SIZE)
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const at = (y * SIZE + x) * 4
      const alpha = data[at + 3] / 255
      const light = 0.299 * data[at] + 0.587 * data[at + 1] + 0.114 * data[at + 2]
      gray[y * SIZE + x] = light * alpha + 91 * (1 - alpha)
      if (data[at + 3] <= OPAQUE) {
        continue
      }
      bottom = Math.max(bottom, y + 1)
      // Only the lower part is the base: masts and arms above may reach further out.
      if (y >= SIZE * 0.44) {
        left = Math.min(left, x)
        right = Math.max(right, x + 1)
      }
    }
  }

  const edges = []
  for (let y = SIZE / 2 + 1; y < SIZE - 1; y += 1) {
    for (let x = 1; x < SIZE - 1; x += 1) {
      const gx = (gray[y * SIZE + x + 1] - gray[y * SIZE + x - 1]) / 2
      const gy = (gray[(y + 1) * SIZE + x] - gray[(y - 1) * SIZE + x]) / 2
      edges.push({ x, y, gx, gy, strength: Math.hypot(gx, gy) })
    }
  }
  const strengths = Float32Array.from(edges, (edge) => edge.strength).sort()
  const threshold = strengths[Math.floor(strengths.length * 0.9)]
  const strong = edges.filter((edge) => edge.strength > threshold)
  const degrees = (edgeAngle(strong, 1) + edgeAngle(strong, -1)) / 2

  const tangent = (value) => Math.tan((value * Math.PI) / 180)
  const round = (value) => Math.round(value * 1000) / 1000
  return {
    left: round(left / SIZE),
    right: round(right / SIZE),
    bottom: round(bottom / SIZE),
    flatten: round(tangent(GRID_DEGREES) / tangent(degrees)),
  }
}

const bases = {}
const files = (await readdir(sourceFolder)).filter((file) => /^bld_.*\.png$/.test(file)).sort()
for (const file of files) {
  bases[file.replace(/\.png$/, '')] = await measure(path.join(sourceFolder, file))
}
await writeFile(outputFile, `${JSON.stringify(bases, null, 2)}\n`)
console.log(`Measured ${files.length} building images.`)
