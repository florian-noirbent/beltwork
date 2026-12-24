import type {
  AiCallPurpose,
  AiCallStatus,
  BotSessionRecorder,
  LanguageModel,
  LanguageModelResult,
  SessionTimer,
  TakeAiCall,
} from '../ports.js'
import { messageOf } from './actions.js'

/** One question to the model, with how to read its answer. */
export interface ModelQuestion<Parsed> {
  readonly purpose: AiCallPurpose
  readonly system: string
  readonly prompt: string
  readonly schema: Readonly<Record<string, unknown>>
  /** The memory before the call. */
  readonly memory: string
  /** How often to ask, at most, while the answers are of no use. Once when left out. */
  readonly attempts?: number
  /** Validates the text, or answers `null` when it is of no use. */
  readonly parse: (text: string) => Parsed | null
  /** The memory after a valid answer. */
  readonly memoryAfter: (parsed: Parsed) => string
}

/** A valid answer, and the memory after it. */
export interface ModelAnswer<Parsed> {
  readonly parsed: Parsed
  readonly memory: string
}

/** Asks the model, or answers `null` when there is no valid answer, whatever the cause. */
export type AskModel = <Parsed>(
  question: ModelQuestion<Parsed>,
) => Promise<ModelAnswer<Parsed> | null>

/**
 * The failures after which asking again may help. A timeout would cost as long again, a limit is
 * still there a moment later, and a refusal or an empty budget stays.
 */
const WORTH_ASKING_AGAIN: ReadonlySet<AiCallStatus> = new Set([
  'invalid_output',
  'truncated',
  'error',
])

/**
 * Builds the function through which a session asks its model. It takes each call from the daily
 * budget first, and records every call: the answers, the failures and the calls the budget refused.
 */
export function modelAsker(ports: {
  readonly model: LanguageModel
  readonly takeAiCall: TakeAiCall
  readonly recorder: BotSessionRecorder
  readonly timer: SessionTimer
}): AskModel {
  const { model, takeAiCall, recorder, timer } = ports

  async function askOnce<Parsed>(
    question: ModelQuestion<Parsed>,
  ): Promise<ModelAnswer<Parsed> | AiCallStatus> {
    const { purpose, system, prompt, schema, memory } = question
    const startedAt = timer.now()
    const base = {
      purpose,
      model: model.name,
      system,
      prompt,
      startedAt,
      memoryBefore: memory,
      memoryAfter: memory,
      responseText: null,
      parsed: null,
      error: null,
      usage: null,
      latencyMs: 0,
    }
    if (!(await takeAiCall())) {
      await recorder.aiCall({ ...base, status: 'budget' })
      return 'budget'
    }

    let result: LanguageModelResult
    try {
      result = await model.complete({ purpose, system, prompt, schema })
    } catch (error) {
      // A model must not throw. A session outlives one that does.
      result = { kind: 'failure', reason: 'error', message: messageOf(error), usage: null }
    }
    const latencyMs = timer.now() - startedAt
    if (result.kind === 'failure') {
      const status: AiCallStatus = result.reason
      const { usage, message } = result
      await recorder.aiCall({ ...base, status, usage, error: message, latencyMs })
      return status
    }

    const { text, usage } = result
    const parsed = question.parse(text)
    const answered = { ...base, usage, responseText: text, latencyMs }
    if (parsed === null) {
      const error = 'the answer holds no valid object'
      await recorder.aiCall({ ...answered, status: 'invalid_output', error })
      return 'invalid_output'
    }
    const memoryAfter = question.memoryAfter(parsed)
    await recorder.aiCall({ ...answered, status: 'ok', parsed, memoryAfter })
    return { parsed, memory: memoryAfter }
  }

  return async (question) => {
    for (let left = question.attempts ?? 1; left > 0; left -= 1) {
      const answer = await askOnce(question)
      if (typeof answer !== 'string') {
        return answer
      }
      if (!WORTH_ASKING_AGAIN.has(answer)) {
        return null
      }
    }
    return null
  }
}
