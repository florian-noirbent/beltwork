import Anthropic from '@anthropic-ai/sdk'
import type { LanguageModel, LanguageModelResult, LanguageModelUsage } from '@beltwork/bots'
import { failure, type FailureReason } from './failure.js'
import type { LanguageModelOptions } from './options.js'

/** Room for the model's thinking and a small JSON answer. */
const MAX_TOKENS = 8000

/** After the first attempt. */
const MAX_RETRIES = 2

/**
 * The Claude Messages API. The answer is held to the schema of the request, and the stable part of
 * the prompt is cached. Without a key the SDK looks for its own credentials.
 */
export function anthropicModel(options: LanguageModelOptions): LanguageModel {
  const { model, baseUrl, apiKey, timeoutMs, fetch } = options
  const client = new Anthropic({
    ...(apiKey === undefined ? {} : { apiKey }),
    ...(baseUrl === undefined ? {} : { baseURL: baseUrl }),
    ...(fetch === undefined ? {} : { fetch }),
    timeout: timeoutMs,
    maxRetries: MAX_RETRIES,
    // The SDK would write requests to the console. Failures are recorded with the call instead.
    logLevel: 'off',
  })
  return {
    name: `anthropic/${model}`,
    async complete({ system, prompt, schema }) {
      try {
        const message = await client.messages.create({
          model,
          max_tokens: MAX_TOKENS,
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: prompt }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: { ...schema } } },
        })
        return resultOf(message, apiKey)
      } catch (error) {
        return failure(reasonOf(error), messageOf(error), apiKey)
      }
    },
  }
}

/** The stop reason comes first: the text of a stopped answer is of no use. */
function resultOf(message: Anthropic.Message, apiKey: string | undefined): LanguageModelResult {
  const usage = usageOf(message.usage)
  switch (message.stop_reason) {
    case 'refusal':
      return failure('refused', 'the model declined the request', apiKey, usage)
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return failure('truncated', `the answer stopped at ${message.stop_reason}`, apiKey, usage)
    case 'schema_enforcement_failed':
      return failure('error', 'the answer did not match the schema', apiKey, usage)
    default: {
      const text = message.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('')
      return { kind: 'answer', text, usage }
    }
  }
}

/** The API counts cached tokens apart. `inputTokens` is the whole prompt. */
function usageOf(usage: Anthropic.Usage): LanguageModelUsage {
  const cached = usage.cache_read_input_tokens ?? 0
  return {
    inputTokens: usage.input_tokens + cached + (usage.cache_creation_input_tokens ?? 0),
    cachedInputTokens: cached,
    outputTokens: usage.output_tokens,
  }
}

function reasonOf(error: unknown): FailureReason {
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return 'timeout'
  }
  return error instanceof Anthropic.RateLimitError ? 'rate_limited' : 'error'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
