import type { LanguageModel, LanguageModelRequest, LanguageModelResult } from '@beltwork/bots'
import { z } from 'zod'
import { failure } from './failure.js'
import type { LanguageModelOptions } from './options.js'

/** The part of a chat completion that the bots read. Local servers leave some fields out. */
const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({ content: z.string().nullish(), refusal: z.string().nullish() }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().nullish(),
      completion_tokens: z.number().nullish(),
      prompt_tokens_details: z.object({ cached_tokens: z.number().nullish() }).nullish(),
    })
    .nullish(),
})

/**
 * A model behind a chat completions endpoint: OpenAI, or a local server such as Ollama or vLLM.
 *
 * It sends no output limit, because servers disagree on the field's name: the timeout bounds an
 * answer that does not end. It does not retry: a bot that gets no answer plays its last strategy.
 */
export function openAiCompatibleModel(
  options: LanguageModelOptions & {
    readonly baseUrl: string
    /** Sent as `reasoning_effort`, or left out when `undefined`. */
    readonly reasoningEffort: string | undefined
  },
): LanguageModel {
  const { model, baseUrl, reasoningEffort, apiKey, timeoutMs, fetch = globalThis.fetch } = options
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`
  return {
    name: `openai_compatible/${model}`,
    async complete(request) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` }),
          },
          body: JSON.stringify({
            ...bodyOf(model, request),
            ...(reasoningEffort === undefined ? {} : { reasoning_effort: reasoningEffort }),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!response.ok) {
          const reason = response.status === 429 ? 'rate_limited' : 'error'
          return failure(reason, `${response.status} ${await response.text()}`, apiKey)
        }
        return resultOf(await response.json(), apiKey)
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError'
        return failure(
          timedOut ? 'timeout' : 'error',
          error instanceof Error ? error.message : String(error),
          apiKey,
        )
      }
    },
  }
}

function bodyOf(model: string, { purpose, system, prompt, schema }: LanguageModelRequest) {
  return {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: `bot_${purpose}`, strict: true, schema },
    },
  }
}

function resultOf(body: unknown, apiKey: string | undefined): LanguageModelResult {
  const parsed = completionSchema.safeParse(body)
  if (!parsed.success) {
    return failure('error', 'the endpoint did not answer a chat completion', apiKey)
  }
  const [choice] = parsed.data.choices
  const { usage: counts } = parsed.data
  const usage = {
    inputTokens: counts?.prompt_tokens ?? null,
    cachedInputTokens: counts?.prompt_tokens_details?.cached_tokens ?? null,
    outputTokens: counts?.completion_tokens ?? null,
  }
  if (choice.finish_reason === 'content_filter' || typeof choice.message.refusal === 'string') {
    return failure('refused', 'the model declined the request', apiKey, usage)
  }
  if (choice.finish_reason === 'length') {
    return failure('truncated', 'the answer stopped at the length limit', apiKey, usage)
  }
  return { kind: 'answer', text: choice.message.content ?? '', usage }
}
