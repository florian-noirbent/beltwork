import type { LanguageModel } from '@beltwork/bots'
import type { Env } from '../../env-schema.js'
import { anthropicModel } from './anthropic.js'
import { openAiCompatibleModel } from './openai-compatible.js'
import type { LanguageModelOptions } from './options.js'

export type LanguageModelEnv = Pick<
  Env,
  | 'BOTS_LLM_PROVIDER'
  | 'BOTS_LLM_MODEL'
  | 'BOTS_LLM_BASE_URL'
  | 'BOTS_LLM_API_KEY'
  | 'BOTS_LLM_REASONING_EFFORT'
  | 'BOTS_LLM_TIMEOUT_MS'
>

export function createLanguageModel(
  env: LanguageModelEnv,
  fetch?: LanguageModelOptions['fetch'],
): LanguageModel | null {
  if (env.BOTS_LLM_MODEL === undefined) {
    return null
  }
  const options: LanguageModelOptions = {
    model: env.BOTS_LLM_MODEL,
    baseUrl: env.BOTS_LLM_BASE_URL,
    apiKey: env.BOTS_LLM_API_KEY,
    timeoutMs: env.BOTS_LLM_TIMEOUT_MS,
    fetch,
  }
  if (env.BOTS_LLM_PROVIDER === 'anthropic') {
    return anthropicModel(options)
  }
  if (options.baseUrl === undefined) {
    // `parseEnv` refuses this already.
    throw new Error('BOTS_LLM_BASE_URL must be set when BOTS_LLM_PROVIDER is openai_compatible')
  }
  return openAiCompatibleModel({
    ...options,
    baseUrl: options.baseUrl,
    reasoningEffort: env.BOTS_LLM_REASONING_EFFORT,
  })
}
