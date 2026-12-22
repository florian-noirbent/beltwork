#!/usr/bin/env node

import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { parseArgs as parseNodeArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createComfyUIProvider } from './image-providers/comfyui.mjs'
import { createOpenAIProvider } from './image-providers/openai.mjs'

const GAME_ASSETS_CONFIG = 'gameconfig/game_assets.json'
const PAGE_ASSETS_CONFIG = 'gameconfig/page-assets.json'

const GAME_NEGATIVE_PROMPT =
  'photorealistic, horror, violence, blood, logo, watermark, text, UI glyphs, over-sharpened, noisy, low-contrast mush, person, people, human, humanoid, character, portrait, face, hands'
const PAGE_NEGATIVE_PROMPT =
  'photorealistic, horror, violence, blood, logo, watermark, text, UI glyphs, over-sharpened, noisy, low-contrast mush, person, people, human, humanoid, character, portrait, face, hands, astronaut, pilot, planet, planets, moon, moons, gas giant, earth-like sphere, planetary horizon, celestial disc, giant orb, skyline city, crowd'
const GLOBAL_ASTEROID_FIELD_REQUIREMENT =
  'Global requirement: asteroid field only, deep-space void background, no planets, no moons, no large celestial discs.'

function parseArgs(argv, forcedTarget = null) {
  const defaults = {
    target: forcedTarget ?? 'all',
    provider: process.env.ASSET_IMAGE_PROVIDER || 'comfyui',
    model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
    background: process.env.OPENAI_IMAGE_BACKGROUND || null,
    comfyUrl: process.env.COMFYUI_URL || 'http://127.0.0.1:8188',
    comfyCheckpoint: process.env.COMFYUI_CHECKPOINT || '',
    comfyWorkflow: process.env.COMFYUI_WORKFLOW || 'auto',
    comfyClip: process.env.COMFYUI_CLIP || '',
    comfyVae: process.env.COMFYUI_VAE || '',
    comfyStyleRef: process.env.COMFYUI_STYLE_REF || '',
    comfyStyleStrength: null,
    comfyBgRemoval: process.env.COMFYUI_BG_REMOVAL ?? 'birefnet_v2_dis5k_bf16.safetensors',
    comfySteps: null,
    comfyCfg: null,
    comfySampler: null,
    comfyScheduler: null,
    comfyDenoise: 1,
    comfyPollMs: 1200,
    comfyTimeoutMs: 300000,
    seedBase: 730001,
    dryRun: false,
    rebuildAll: false,
    only: null,
    limit: null,
  }

  const { values } = parseNodeArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      'dry-run': { type: 'boolean' },
      target: { type: 'string' },
      provider: { type: 'string' },
      model: { type: 'string' },
      background: { type: 'string' },
      'comfy-url': { type: 'string' },
      'comfy-checkpoint': { type: 'string' },
      'comfy-workflow': { type: 'string' },
      'comfy-clip': { type: 'string' },
      'comfy-vae': { type: 'string' },
      'comfy-style-ref': { type: 'string' },
      'comfy-style-strength': { type: 'string' },
      'comfy-bg-removal': { type: 'string' },
      'comfy-steps': { type: 'string' },
      'comfy-cfg': { type: 'string' },
      'comfy-sampler': { type: 'string' },
      'comfy-scheduler': { type: 'string' },
      'comfy-denoise': { type: 'string' },
      'comfy-poll-ms': { type: 'string' },
      'comfy-timeout-ms': { type: 'string' },
      'seed-base': { type: 'string' },
      'rebuild-all': { type: 'boolean' },
      only: { type: 'string' },
      limit: { type: 'string' },
      help: { type: 'boolean' },
    },
  })

  if (values.help) {
    printHelp()
    process.exit(0)
  }

  let only = null
  if (values.only) {
    only = new Set(
      values.only
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    )
  }

  let limit = null
  if (values.limit !== undefined) {
    const parsed = Number.parseInt(values.limit, 10)
    if (!Number.isNaN(parsed) && parsed > 0) {
      limit = parsed
    }
  }

  const parseNumber = (value, fallback) => {
    if (value === undefined) {
      return fallback
    }
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }

  const target = (forcedTarget ?? values.target ?? defaults.target).toLowerCase()
  if (!['all', 'game', 'pages'].includes(target)) {
    throw new Error(`Unsupported target: ${target}. Expected one of: all, game, pages.`)
  }

  return {
    target,
    provider: (values.provider ?? defaults.provider).toLowerCase(),
    model: values.model ?? defaults.model,
    background: values.background ?? defaults.background,
    comfyUrl: values['comfy-url'] ?? defaults.comfyUrl,
    comfyCheckpoint: values['comfy-checkpoint'] ?? defaults.comfyCheckpoint,
    comfyWorkflow: values['comfy-workflow'] ?? defaults.comfyWorkflow,
    comfyClip: values['comfy-clip'] ?? defaults.comfyClip,
    comfyVae: values['comfy-vae'] ?? defaults.comfyVae,
    comfyStyleRef: values['comfy-style-ref']
      ? path.resolve(values['comfy-style-ref'])
      : defaults.comfyStyleRef
        ? path.resolve(defaults.comfyStyleRef)
        : '',
    comfyStyleStrength: parseNumber(values['comfy-style-strength'], defaults.comfyStyleStrength),
    comfyBgRemoval:
      values['comfy-bg-removal'] === 'none'
        ? ''
        : (values['comfy-bg-removal'] ?? defaults.comfyBgRemoval),
    comfySteps: parseNumber(values['comfy-steps'], defaults.comfySteps),
    comfyCfg: parseNumber(values['comfy-cfg'], defaults.comfyCfg),
    comfySampler: values['comfy-sampler'] ?? defaults.comfySampler,
    comfyScheduler: values['comfy-scheduler'] ?? defaults.comfyScheduler,
    comfyDenoise: parseNumber(values['comfy-denoise'], defaults.comfyDenoise),
    comfyPollMs: parseNumber(values['comfy-poll-ms'], defaults.comfyPollMs),
    comfyTimeoutMs: parseNumber(values['comfy-timeout-ms'], defaults.comfyTimeoutMs),
    seedBase: parseNumber(values['seed-base'], defaults.seedBase),
    dryRun: values['dry-run'] ?? defaults.dryRun,
    rebuildAll: values['rebuild-all'] ?? defaults.rebuildAll,
    only,
    limit,
  }
}

function printHelp() {
  console.log('Usage: npm run assets:generate:assets -- -- [options]')
  console.log('')
  console.log('Options:')
  console.log('  --dry-run                   Print plan without generating images')
  console.log('  --target <name>             all (default), game, or pages')
  console.log('  --provider <name>           Provider: comfyui (default) or openai')
  console.log('  --model <name>              Image model (default: gpt-image-1)')
  console.log('  --background <mode>         OpenAI background override')
  console.log('  --comfy-url <url>           ComfyUI endpoint (default: http://127.0.0.1:8188)')
  console.log('  --comfy-checkpoint <name>   ComfyUI checkpoint name (required for comfyui)')
  console.log(
    '  --comfy-workflow <name>     auto (default, from the model file name), checkpoint, krea2-turbo,',
  )
  console.log('                              krea2-style-reference, flux3-klein, ming-image,')
  console.log('                              qwen-image-2.1 or minimax-h3-image')
  console.log('  --comfy-clip <name>         Text encoder override (krea2 and ming workflows)')
  console.log('  --comfy-vae <name>          VAE override (krea2 and ming workflows)')
  console.log(
    '  --comfy-style-ref <image>   Style reference image (switches krea2 to style reference)',
  )
  console.log('  --comfy-style-strength <n>  Style reference LoRA strength (default: 1)')
  console.log(
    '  --comfy-bg-removal <name>   Background removal model for transparent assets, or none',
  )
  console.log('                              (default: birefnet_v2_dis5k_bf16.safetensors)')
  console.log('  --comfy-steps <n>           ComfyUI sampler steps (default: per workflow)')
  console.log('  --comfy-cfg <n>             ComfyUI cfg scale (default: per workflow)')
  console.log('  --comfy-sampler <name>      ComfyUI sampler (default: per workflow)')
  console.log('  --comfy-scheduler <name>    ComfyUI scheduler (default: per workflow)')
  console.log('  --comfy-denoise <n>         ComfyUI denoise strength (default: 1)')
  console.log('  --comfy-poll-ms <n>         ComfyUI poll interval ms (default: 1200)')
  console.log('  --comfy-timeout-ms <n>      ComfyUI timeout ms (default: 300000)')
  console.log('  --seed-base <n>             Base seed for deterministic generation order')
  console.log('  --rebuild-all               Regenerate all assets, including existing files')
  console.log('  --only <id,id,...>          Generate only specific asset ids')
  console.log('  --limit <n>                 Generate only first n selected assets')
  console.log('  --help                      Show this help text')
}

async function loadAssetSpecs(configPath, arrayKey, type) {
  const raw = await fs.readFile(configPath, 'utf8')
  const sanitized = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  const json = JSON.parse(sanitized)
  const entries = json[arrayKey]
  if (!Array.isArray(entries)) {
    throw new Error(`Expected array at ${configPath} -> ${arrayKey}`)
  }

  const seen = new Set()
  const specs = []

  for (const entry of entries) {
    const id = entry?.id
    const outputPath = entry?.output_path
    const size = entry?.size
    const outputBackground = entry?.output_background
    const masterPrompt = entry?.master_prompt
    const description = entry?.asset_visual_description

    if (!id || typeof id !== 'string') {
      throw new Error(`Each ${type} asset requires a string id.`)
    }
    if (seen.has(id)) {
      throw new Error(`Duplicate ${type} asset id: ${id}`)
    }
    seen.add(id)
    if (!outputPath || typeof outputPath !== 'string') {
      throw new Error(`Missing output_path for ${id}`)
    }
    if (!size || typeof size !== 'string') {
      throw new Error(`Missing size for ${id}`)
    }
    if (outputBackground !== 'opaque' && outputBackground !== 'transparent') {
      throw new Error(`Invalid output_background for ${id}. Expected "opaque" or "transparent".`)
    }
    if (!masterPrompt || typeof masterPrompt !== 'string') {
      throw new Error(`Missing master_prompt for ${id}`)
    }
    if (!description || typeof description !== 'string') {
      throw new Error(`Missing asset_visual_description for ${id}`)
    }

    const variants = entry?.variants ?? 0
    if (variants !== 0 && (!Number.isInteger(variants) || variants < 1)) {
      throw new Error(`Invalid variants for ${id}. Expected a positive whole number.`)
    }
    // `variants: n` writes `<id>_v1` to `<id>_v<n>` next to `output_path`, with different seeds;
    // the client picks one per entity. Without it, the one image at `output_path`.
    const outputs =
      variants === 0
        ? [{ id, outputPath }]
        : Array.from({ length: variants }, (_, index) => ({
            id: `${id}_v${index + 1}`,
            outputPath: outputPath.replace(/\.png$/i, `_v${index + 1}.png`),
          }))
    for (const output of outputs) {
      specs.push({
        id: output.id,
        type,
        outputPath: path.resolve(output.outputPath),
        size,
        outputBackground,
        masterPrompt,
        description,
        manifest: configPath,
      })
    }
  }

  return specs
}

function buildPrompt(spec) {
  if (spec.type === 'pages') {
    return `${spec.masterPrompt} ${GLOBAL_ASTEROID_FIELD_REQUIREMENT} Asset focus: ${spec.description}`
  }
  if (spec.masterPrompt.includes('{subject}')) {
    // Cel-shaded paragraph template of gameconfig/README.md: the description fills the slot.
    return spec.masterPrompt.replace('{subject}', spec.description.replace(/\.\s*$/, ''))
  }
  return `${spec.masterPrompt} Asset focus: ${spec.description}`
}

function negativePromptFor(spec) {
  return spec.type === 'pages' ? PAGE_NEGATIVE_PROMPT : GAME_NEGATIVE_PROMPT
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

function createProvider(opts, size, seed) {
  if (opts.provider === 'openai') {
    return createOpenAIProvider({
      apiKey: process.env.OPENAI_API_KEY,
      model: opts.model,
      size,
      background: opts.background,
    })
  }

  if (opts.provider === 'comfyui') {
    if (!opts.comfyCheckpoint && !opts.dryRun) {
      throw new Error('COMFYUI_CHECKPOINT or --comfy-checkpoint is required for provider=comfyui.')
    }

    return createComfyUIProvider({
      endpoint: opts.comfyUrl,
      checkpoint: opts.comfyCheckpoint,
      workflow: opts.comfyWorkflow,
      clip: opts.comfyClip,
      vae: opts.comfyVae,
      styleReference: opts.comfyStyleRef,
      styleStrength: opts.comfyStyleStrength,
      backgroundRemoval: opts.comfyBgRemoval,
      size,
      steps: opts.comfySteps,
      cfg: opts.comfyCfg,
      samplerName: opts.comfySampler,
      scheduler: opts.comfyScheduler,
      denoise: opts.comfyDenoise,
      pollMs: opts.comfyPollMs,
      timeoutMs: opts.comfyTimeoutMs,
      seed,
    })
  }

  throw new Error(`Unsupported provider: ${opts.provider}`)
}

export async function run(argv = process.argv.slice(2), forcedTarget = null) {
  const opts = parseArgs(argv, forcedTarget)

  const loaded = []
  if (opts.target === 'all' || opts.target === 'game') {
    loaded.push(...(await loadAssetSpecs(GAME_ASSETS_CONFIG, 'game_assets', 'game')))
  }
  if (opts.target === 'all' || opts.target === 'pages') {
    loaded.push(...(await loadAssetSpecs(PAGE_ASSETS_CONFIG, 'page_assets', 'pages')))
  }

  let selected = loaded
  if (opts.only) {
    selected = selected.filter((spec) => opts.only.has(spec.id))
  }
  if (opts.limit) {
    selected = selected.slice(0, opts.limit)
  }

  if (selected.length === 0) {
    console.log('No asset ids selected. Nothing to generate.')
    return
  }

  const planned = []
  let skippedExisting = 0
  for (const spec of selected) {
    await fs.mkdir(path.dirname(spec.outputPath), { recursive: true })
    const exists = await fileExists(spec.outputPath)
    if (!opts.rebuildAll && exists) {
      skippedExisting += 1
      continue
    }
    planned.push(spec)
  }

  console.log(`Target: ${opts.target}`)
  console.log(`Provider: ${opts.provider}`)
  console.log(`Model: ${opts.provider === 'comfyui' ? opts.comfyCheckpoint : opts.model}`)
  console.log(`Selected assets: ${selected.length}`)
  console.log(`Existing skipped: ${skippedExisting}`)
  console.log(`To generate: ${planned.length}`)

  if (opts.dryRun) {
    for (const spec of planned) {
      console.log(`[dry-run] generate ${spec.id}.png @ ${spec.size} -> ${spec.outputPath}`)
    }
    if (!opts.rebuildAll && skippedExisting > 0) {
      console.log('[dry-run] existing files would be skipped')
    }
    return
  }

  if (planned.length === 0) {
    console.log('Nothing to generate. Use --rebuild-all to regenerate existing assets.')
    return
  }

  for (let i = 0; i < planned.length; i += 1) {
    const spec = planned[i]
    const seed = opts.seedBase + i
    const provider = createProvider(opts, spec.size, seed)
    const positivePrompt = buildPrompt(spec)
    const negativePrompt = negativePromptFor(spec)

    console.log(
      `[${i + 1}/${planned.length}] Generating ${spec.id} (${spec.type}, ${spec.size}) from ${spec.manifest}...`,
    )
    await provider.generate({
      id: spec.id,
      outputPath: spec.outputPath,
      positivePrompt,
      negativePrompt,
      outputBackground: spec.outputBackground,
    })
    console.log(`Saved ${spec.outputPath}`)
  }

  console.log('Done.')
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  run().catch((error) => {
    console.error(error?.message || error)
    process.exit(1)
  })
}
