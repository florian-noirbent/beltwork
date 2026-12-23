import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

function parseSize(size) {
  const match = /^(\d+)x(\d+)$/i.exec(size)
  if (!match) {
    throw new Error(`Invalid size format: ${size}. Expected <width>x<height>.`)
  }

  const width = Number.parseInt(match[1], 10)
  const height = Number.parseInt(match[2], 10)
  return { width, height }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const WORKFLOW_DIR = path.join(__dirname, 'comfyui-workflows')

// One preset per model family. `checkpoint` is the classic all-in-one checkpoint graph
// (SDXL, SD3.5). The others load a diffusion model, text encoder and VAE separately.
export const COMFY_WORKFLOW_PRESETS = {
  checkpoint: {
    template: 'checkpoint.json',
    defaults: { steps: 28, cfg: 4.5, samplerName: 'euler', scheduler: 'normal' },
  },
  'krea2-turbo': {
    template: 'krea2-turbo.json',
    defaults: { steps: 8, cfg: 1, samplerName: 'euler', scheduler: 'simple' },
    clip: 'qwen3vl_4b_fp8_scaled.safetensors',
    vae: 'qwen_image_vae.safetensors',
  },
  'krea2-style-reference': {
    template: 'krea2-style-reference.json',
    defaults: { steps: 8, cfg: 1, samplerName: 'euler', scheduler: 'simple' },
    clip: 'qwen3vl_4b_fp8_scaled.safetensors',
    vae: 'qwen_image_vae.safetensors',
    styleLora: 'krea2_style_reference.safetensors',
  },
  'flux3-klein': {
    template: 'flux3-klein.json',
    defaults: { steps: 15, cfg: 1, samplerName: 'er_sde', scheduler: 'simple' },
    // Same Qwen3-VL 4B text encoder as Krea 2; the VAE is ae.safetensors of the BFL repo.
    clip: 'qwen3vl_4b_fp8_scaled.safetensors',
    vae: 'flux3-klein-ae.safetensors',
  },
  'qwen-image-2.1': {
    // Turbo checkpoint: 8 steps through fixed sigmas in the workflow; steps and scheduler are unused.
    template: 'qwen-image-2.1.json',
    defaults: { steps: 8, cfg: 1, samplerName: 'euler', scheduler: 'simple' },
    clip: 'qwen3vl_8b_w4a8.safetensors',
    vae: 'qwen_image_2.1_vae_bf16.safetensors',
  },
  'minimax-h3-image': {
    // Native around 16 MP and weak under 4 MP: render at twice the size, then scale down.
    template: 'minimax-h3-image.json',
    defaults: { steps: 6, cfg: 1, samplerName: 'euler', scheduler: 'simple' },
    clip: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
    vae: 'minimax_h3_image_vae_fp16.safetensors',
    renderScale: 2,
  },
  'ming-image': {
    template: 'ming-image.json',
    defaults: { steps: 12, cfg: 1, samplerName: 'euler', scheduler: 'simple' },
    clip: 'ming_image_0.2_ling_mini_2.0_w4a8.safetensors',
    vae: 'ming_image_vae_bf16.safetensors',
  },
}

export function resolveComfyWorkflow(checkpoint, workflow, styleReference) {
  if (workflow && workflow !== 'auto') {
    if (!COMFY_WORKFLOW_PRESETS[workflow]) {
      throw new Error(
        `Unknown ComfyUI workflow: ${workflow}. Expected one of: auto, ${Object.keys(COMFY_WORKFLOW_PRESETS).join(', ')}.`,
      )
    }
    return workflow
  }
  const name = (checkpoint ?? '').toLowerCase()
  if (name.startsWith('krea2')) {
    return styleReference ? 'krea2-style-reference' : 'krea2-turbo'
  }
  if (name.startsWith('flux3-image-klein')) {
    return 'flux3-klein'
  }
  if (name.startsWith('qwen_image_2.1')) {
    return 'qwen-image-2.1'
  }
  if (name.startsWith('minimax_h3_image')) {
    return 'minimax-h3-image'
  }
  if (name.startsWith('ming_image')) {
    return 'ming-image'
  }
  return 'checkpoint'
}

// Adds a background removal pass in front of the SaveImage node: the model returns the subject
// mask, and JoinImageWithAlpha takes the transparent part, hence the InvertMask.
export function addBackgroundRemoval(promptGraph, modelName) {
  const saveEntry = Object.entries(promptGraph).find(([, node]) => node.class_type === 'SaveImage')
  if (!saveEntry) {
    throw new Error('ComfyUI workflow has no SaveImage node.')
  }
  const [, saveNode] = saveEntry
  const imageSource = saveNode.inputs.images
  promptGraph.bg_model = {
    class_type: 'LoadBackgroundRemovalModel',
    inputs: { bg_removal_name: modelName },
  }
  promptGraph.bg_mask = {
    class_type: 'RemoveBackground',
    inputs: { bg_removal_model: ['bg_model', 0], image: imageSource, resolution: 1024 },
  }
  promptGraph.bg_invert = { class_type: 'InvertMask', inputs: { mask: ['bg_mask', 0] } }
  promptGraph.bg_join = {
    class_type: 'JoinImageWithAlpha',
    inputs: { image: imageSource, alpha: ['bg_invert', 0] },
  }
  saveNode.inputs.images = ['bg_join', 0]
  return promptGraph
}

async function loadWorkflowTemplate(preset) {
  const raw = await fs.readFile(path.join(WORKFLOW_DIR, preset.template), 'utf8')
  return JSON.parse(raw)
}

async function uploadStyleReference(endpoint, filePath) {
  const bytes = await fs.readFile(filePath)
  const form = new FormData()
  form.append('image', new Blob([bytes], { type: 'image/png' }), path.basename(filePath))
  form.append('overwrite', 'true')
  const response = await fetch(new URL('/upload/image', endpoint), { method: 'POST', body: form })
  if (!response.ok) {
    throw new Error(`ComfyUI style reference upload failed: HTTP ${response.status}`)
  }
  const json = await response.json()
  return json.subfolder ? `${json.subfolder}/${json.name}` : json.name
}

function replacePlaceholders(value, placeholders) {
  if (typeof value === 'string') {
    if (Object.prototype.hasOwnProperty.call(placeholders, value)) {
      return placeholders[value]
    }
    return value
  }

  if (Array.isArray(value)) {
    return value.map((item) => replacePlaceholders(item, placeholders))
  }

  if (value && typeof value === 'object') {
    const output = {}
    for (const [key, childValue] of Object.entries(value)) {
      output[key] = replacePlaceholders(childValue, placeholders)
    }
    return output
  }

  return value
}

function buildWorkflowFromTemplate(template, placeholders) {
  return replacePlaceholders(template, placeholders)
}

function extractImageRef(history, promptId) {
  const run = history?.[promptId]
  const outputs = run?.outputs
  if (!outputs || typeof outputs !== 'object') {
    return null
  }

  for (const nodeOutput of Object.values(outputs)) {
    const images = nodeOutput?.images
    if (Array.isArray(images) && images.length > 0) {
      return images[0]
    }
  }

  return null
}

async function downloadComfyImage(endpoint, imageRef, outputPath) {
  const url = new URL('/view', endpoint)
  url.searchParams.set('filename', imageRef.filename)
  url.searchParams.set('subfolder', imageRef.subfolder ?? '')
  url.searchParams.set('type', imageRef.type ?? 'output')

  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`ComfyUI image download failed: HTTP ${response.status}`)
  }

  const arrayBuffer = await response.arrayBuffer()
  await fs.writeFile(outputPath, Buffer.from(arrayBuffer))
}

export function createComfyUIProvider(config) {
  const endpoint = new URL(config.endpoint.endsWith('/') ? config.endpoint : `${config.endpoint}/`)
  const { width, height } = parseSize(config.size)
  const seed = config.seed ?? Math.floor(Math.random() * 9_999_999_999)
  const workflowName = resolveComfyWorkflow(
    config.checkpoint,
    config.workflow,
    config.styleReference,
  )
  // One provider can serve a whole batch (generate-assets-openai.mjs makes one per run), so each
  // call takes the next seed: images of the same prompt, such as the variants of an asteroid
  // template, come out different. `spec.seed` overrides it.
  let generateCount = 0
  const preset = COMFY_WORKFLOW_PRESETS[workflowName]
  const workflowTemplatePromise = loadWorkflowTemplate(preset)
  let styleReferencePromise = null
  if (workflowName === 'krea2-style-reference' && !config.styleReference) {
    throw new Error('The krea2-style-reference workflow needs --comfy-style-ref <image>.')
  }

  const settings = {
    steps: config.steps ?? preset.defaults.steps,
    cfg: config.cfg ?? preset.defaults.cfg,
    samplerName: config.samplerName ?? preset.defaults.samplerName,
    scheduler: config.scheduler ?? preset.defaults.scheduler,
    denoise: config.denoise ?? 1,
    clip: config.clip || preset.clip || '',
    vae: config.vae || preset.vae || '',
    styleLora: preset.styleLora ?? '',
    styleStrength: config.styleStrength ?? 1,
    backgroundRemoval: config.backgroundRemoval || '',
  }

  return {
    name: 'comfyui',
    workflow: workflowName,
    settings,
    async generate(spec) {
      if (!config.checkpoint) {
        throw new Error(
          'COMFYUI_CHECKPOINT or --comfy-checkpoint is required for provider=comfyui.',
        )
      }

      const callSeed = spec.seed ?? seed + generateCount
      generateCount += 1
      const workflowTemplate = await workflowTemplatePromise
      let styleReferenceName = ''
      if (workflowName === 'krea2-style-reference') {
        styleReferencePromise ??= uploadStyleReference(endpoint, config.styleReference)
        styleReferenceName = await styleReferencePromise
      }
      const promptGraph = buildWorkflowFromTemplate(workflowTemplate, {
        __CHECKPOINT__: config.checkpoint,
        __CLIP__: settings.clip,
        __VAE__: settings.vae,
        __STYLE_LORA__: settings.styleLora,
        __STYLE_STRENGTH__: settings.styleStrength,
        __STYLE_REFERENCE__: styleReferenceName,
        __POSITIVE_PROMPT__: spec.positivePrompt,
        __NEGATIVE_PROMPT__: spec.negativePrompt,
        __WIDTH__: width,
        __HEIGHT__: height,
        __RENDER_WIDTH__: width * (preset.renderScale ?? 1),
        __RENDER_HEIGHT__: height * (preset.renderScale ?? 1),
        __SEED__: callSeed,
        __STEPS__: settings.steps,
        __CFG__: settings.cfg,
        __SAMPLER_NAME__: settings.samplerName,
        __SCHEDULER__: settings.scheduler,
        __DENOISE__: settings.denoise,
        __FILENAME_PREFIX__: spec.id,
      })
      if (spec.outputBackground === 'transparent' && config.backgroundRemoval) {
        addBackgroundRemoval(promptGraph, config.backgroundRemoval)
      }

      const promptResponse = await fetch(new URL('/prompt', endpoint), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: promptGraph }),
      })

      if (!promptResponse.ok) {
        const body = await promptResponse.text()
        throw new Error(`ComfyUI prompt submission failed: HTTP ${promptResponse.status} ${body}`)
      }

      const promptJson = await promptResponse.json()
      const promptId = promptJson?.prompt_id
      if (!promptId) {
        throw new Error('ComfyUI response missing prompt_id.')
      }

      const deadline = Date.now() + config.timeoutMs
      while (Date.now() < deadline) {
        const historyResponse = await fetch(new URL(`/history/${promptId}`, endpoint))
        if (!historyResponse.ok) {
          throw new Error(`ComfyUI history lookup failed: HTTP ${historyResponse.status}`)
        }

        const history = await historyResponse.json()
        const status = history?.[promptId]?.status
        if (status?.status_str === 'error') {
          const failure = status.messages?.find(([type]) => type === 'execution_error')?.[1]
          throw new Error(
            `ComfyUI failed on ${spec.id}: ${failure?.exception_message?.trim() ?? 'execution error'}`,
          )
        }
        const imageRef = extractImageRef(history, promptId)
        if (imageRef) {
          await downloadComfyImage(endpoint, imageRef, spec.outputPath)
          return
        }

        await sleep(config.pollMs)
      }

      throw new Error(`Timed out waiting for ComfyUI output for ${spec.id}.`)
    },
  }
}
