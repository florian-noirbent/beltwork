#!/usr/bin/env node

import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { parseArgs as parseNodeArgs } from 'node:util'
import { createComfyUIProvider, resolveComfyWorkflow } from './image-providers/comfyui.mjs'
import { createOpenAIProvider } from './image-providers/openai.mjs'

const NEGATIVE_PROMPT =
  'photorealistic, horror, weapon focus, violence, blood, text, watermark, logo, low contrast, blurry, noisy background, cluttered composition'

const CONFIG_FILES = [
  ['gameconfig/resources.json', 'resources', 'ressources'],
  ['gameconfig/buildings.json', 'buildings', 'buildings'],
  ['gameconfig/blueprints.json', 'blueprints', 'blueprints'],
  ['gameconfig/asteroids.json', 'asteroid_templates', 'asteroids'],
]

function parseArgs(argv) {
  const defaults = {
    provider: process.env.ASSET_IMAGE_PROVIDER || 'comfyui',
    model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
    size: process.env.IMAGE_SIZE || process.env.OPENAI_IMAGE_SIZE || '1024x1024',
    outDir: path.resolve('apps/web/public/assets/icons'),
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
      provider: { type: 'string' },
      model: { type: 'string' },
      size: { type: 'string' },
      'out-dir': { type: 'string' },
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

  return {
    provider: (values.provider ?? defaults.provider).toLowerCase(),
    model: values.model ?? defaults.model,
    size: values.size ?? defaults.size,
    outDir: values['out-dir'] ? path.resolve(values['out-dir']) : defaults.outDir,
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
    dryRun: values['dry-run'] ?? defaults.dryRun,
    rebuildAll: values['rebuild-all'] ?? defaults.rebuildAll,
    only,
    limit,
  }
}

function printHelp() {
  console.log('Usage: npm run assets:generate -- -- [options]')
  console.log('')
  console.log('Options:')
  console.log('  --dry-run                   Print plan without generating images')
  console.log('  --provider <name>           Provider: comfyui (default) or openai')
  console.log('  --model <name>              Image model (default: gpt-image-1)')
  console.log('  --size <WxH>                Output image size (default: 1024x1024)')
  console.log('  --background <mode>         Background override (transparent or opaque)')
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
  console.log('  --rebuild-all               Regenerate all icons, including existing files')
  console.log('  --out-dir <path>            Output directory')
  console.log('  --only <id,id,...>          Generate only specific icon ids')
  console.log('  --limit <n>                 Generate only first n icons')
  console.log('  --help                      Show this help text')
}

async function loadIconSpecsFromConfig() {
  const specs = []

  for (const [filePath, arrayKey, folder] of CONFIG_FILES) {
    const raw = await fs.readFile(filePath, 'utf8')
    const sanitized = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
    const json = JSON.parse(sanitized)
    const list = json[arrayKey]
    const familyMasterPrompt = json.icon_master_prompt
    const familyOutputBackground = json.icon_output_background ?? null

    if (!Array.isArray(list)) {
      throw new Error(`Expected array at ${filePath} -> ${arrayKey}`)
    }
    if (!familyMasterPrompt) {
      throw new Error(`Missing icon_master_prompt in ${filePath}.`)
    }

    for (const entry of list) {
      if (!entry?.icon) {
        continue
      }

      if (!entry.icon_visual_description) {
        throw new Error(`Missing icon_visual_description for ${entry.icon} in ${filePath}.`)
      }

      const base = {
        folder,
        masterPrompt: familyMasterPrompt,
        outputBackground: familyOutputBackground,
      }
      // An asteroid template with `icon_variants` gets `<icon>_v1` to `<icon>_v<n>`, one prompt
      // and a different seed each; the map picks one per asteroid. Otherwise the one `<icon>`.
      const variantCount = entry.icon_variants ?? 0
      if (variantCount > 0) {
        for (let variant = 1; variant <= variantCount; variant += 1) {
          specs.push({
            ...base,
            id: `${entry.icon}_v${variant}`,
            description: entry.icon_visual_description,
          })
        }
      } else {
        specs.push({ ...base, id: entry.icon, description: entry.icon_visual_description })
      }
      // A building's `icon_level_visuals` add `<icon>_lv<from_level>`, its look from that level.
      for (const visual of entry.icon_level_visuals ?? []) {
        specs.push({
          ...base,
          id: `${entry.icon}_lv${visual.from_level}`,
          description: visual.icon_visual_description,
        })
      }
    }
  }

  const byId = new Map()
  for (const spec of specs) {
    if (!byId.has(spec.id)) {
      byId.set(spec.id, {
        description: spec.description,
        folder: spec.folder,
        masterPrompt: spec.masterPrompt,
        outputBackground: spec.outputBackground,
      })
      continue
    }

    const existing = byId.get(spec.id)
    if (existing.description !== spec.description) {
      throw new Error(`Conflicting icon_visual_description values for ${spec.id}.`)
    }

    if (existing.folder !== spec.folder) {
      throw new Error(`Conflicting folder values for ${spec.id}.`)
    }
    if (existing.masterPrompt !== spec.masterPrompt) {
      throw new Error(`Conflicting icon_master_prompt values for ${spec.id}.`)
    }
    if (existing.outputBackground !== spec.outputBackground) {
      throw new Error(`Conflicting icon_output_background values for ${spec.id}.`)
    }
  }

  return [...byId.entries()].map(([id, value]) => ({
    id,
    description: value.description,
    folder: value.folder,
    masterPrompt: value.masterPrompt,
    outputBackground: value.outputBackground,
  }))
}

/**
 * Builds the positive prompt of one icon. A master prompt with a `{subject}` slot (the cel-shaded
 * paragraph template of gameconfig/README.md) gets the description in that slot; an older master
 * prompt without one gets it appended.
 */
function buildPrompt(masterPrompt, description) {
  if (masterPrompt.includes('{subject}')) {
    return masterPrompt.replace('{subject}', description.replace(/\.\s*$/, ''))
  }
  return `${masterPrompt} Asset focus: ${description}`
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const provider = createProvider(opts)

  const iconSpecs = await loadIconSpecsFromConfig()
  let selected = iconSpecs
  if (opts.only) {
    selected = selected.filter((spec) => opts.only.has(spec.id))
  }
  if (opts.limit) {
    selected = selected.slice(0, opts.limit)
  }

  if (selected.length === 0) {
    console.log('No icon ids selected. Nothing to generate.')
    return
  }

  await fs.mkdir(opts.outDir, { recursive: true })

  const planned = []
  let skippedExisting = 0
  for (const spec of selected) {
    const outputDir = path.join(opts.outDir, spec.folder)
    await fs.mkdir(outputDir, { recursive: true })
    const outputPath = path.join(outputDir, `${spec.id}.png`)
    const exists = await fileExists(outputPath)
    if (!opts.rebuildAll && exists) {
      skippedExisting += 1
      continue
    }
    planned.push({ ...spec, outputPath })
  }

  console.log(`Output dir: ${opts.outDir}`)
  console.log(`Provider: ${provider.name}`)
  console.log(`Model: ${opts.provider === 'comfyui' ? opts.comfyCheckpoint : opts.model}`)
  if (provider.workflow) {
    console.log(`ComfyUI workflow: ${provider.workflow} ${JSON.stringify(provider.settings)}`)
  }
  console.log(`Size: ${opts.size}`)
  console.log(`Background: ${opts.background ?? 'family-config'}`)
  console.log(`Selected icons: ${selected.length}`)
  console.log(`Existing skipped: ${skippedExisting}`)
  console.log(`To generate: ${planned.length}`)

  if (opts.dryRun) {
    for (const spec of planned) {
      console.log(`[dry-run] generate ${spec.id}.png`)
    }
    if (!opts.rebuildAll && skippedExisting > 0) {
      console.log('[dry-run] existing files would be skipped')
    }
    return
  }

  if (planned.length === 0) {
    console.log('Nothing to generate. Use --rebuild-all to regenerate existing icons.')
    return
  }

  for (let i = 0; i < planned.length; i += 1) {
    const { id, description, outputPath, masterPrompt, outputBackground } = planned[i]
    const positivePrompt = buildPrompt(masterPrompt, description)

    console.log(`[${i + 1}/${planned.length}] Generating ${id}...`)
    await provider.generate({
      id,
      outputPath,
      positivePrompt,
      negativePrompt: NEGATIVE_PROMPT,
      outputBackground: opts.background ?? outputBackground,
    })
    console.log(`Saved ${outputPath}`)
  }

  console.log('Done.')
}

main().catch((error) => {
  console.error(error?.message || error)
  process.exit(1)
})

function createProvider(opts) {
  if (opts.provider === 'openai') {
    return createOpenAIProvider({
      apiKey: process.env.OPENAI_API_KEY,
      model: opts.model,
      size: opts.size,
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
      size: opts.size,
      steps: opts.comfySteps,
      // Icons historically used cfg 7 with SDXL/SD3.5 checkpoints; other workflows use their preset.
      cfg:
        opts.comfyCfg ??
        (resolveComfyWorkflow(opts.comfyCheckpoint, opts.comfyWorkflow, opts.comfyStyleRef) ===
        'checkpoint'
          ? 7
          : null),
      samplerName: opts.comfySampler,
      scheduler: opts.comfyScheduler,
      denoise: opts.comfyDenoise,
      pollMs: opts.comfyPollMs,
      timeoutMs: opts.comfyTimeoutMs,
    })
  }

  throw new Error(`Unsupported provider: ${opts.provider}`)
}
