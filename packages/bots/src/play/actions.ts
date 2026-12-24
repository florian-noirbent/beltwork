import { RATE_LIMITED_ERROR_CODE } from '@beltwork/contracts'
import { errorCodeOf, isSuccess, type AnyReply, type SuccessBody } from '../game/view.js'
import { permille } from '../game/units.js'
import type { BotSessionRecorder, Random01, SessionTimer } from '../ports.js'

interface ActionNote {
  readonly kind: string
  readonly reason: string
  readonly detail: Readonly<Record<string, unknown>>
}

/** For an answer that no contract declares, or a lost connection. */
const REQUEST_FAILED = 'request_failed'

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Sends the commands of a session and records them. It also makes the mistakes of a profile: an
 * action left out on purpose.
 */
export class Actions {
  /** `null` after a success. */
  lastCode: string | null = null
  readonly #recorder: BotSessionRecorder
  readonly #timer: SessionTimer
  readonly #random: Random01
  readonly #mistakeShare: number
  readonly #noted = new Set<string>()
  #blocked = false

  constructor(
    recorder: BotSessionRecorder,
    timer: SessionTimer,
    random: Random01,
    mistakePermille: number,
  ) {
    this.#recorder = recorder
    this.#timer = timer
    this.#random = random
    this.#mistakeShare = permille(mistakePermille)
  }

  /**
   * The client sent too much or lost the API. The bot then sends no command until its next look.
   */
  get blocked(): boolean {
    return this.#blocked
  }

  unblock(): void {
    this.#blocked = false
  }

  async command<Reply extends AnyReply>(
    note: ActionNote,
    send: () => Promise<Reply>,
    { forgettable }: { readonly forgettable: boolean } = { forgettable: true },
  ): Promise<SuccessBody<Reply> | null> {
    if (this.#blocked) {
      return null
    }
    if (forgettable && this.#random() < this.#mistakeShare) {
      this.lastCode = null
      await this.record(note, 'skipped', 'mistake')
      return null
    }
    let reply: Reply
    try {
      reply = await send()
    } catch (error) {
      await this.failed(note, error)
      return null
    }
    if (isSuccess(reply)) {
      this.lastCode = null
      await this.record(note, 'ok', null)
      return reply.body
    }
    this.lastCode = errorCodeOf(reply.body)
    this.#blocked = this.lastCode === RATE_LIMITED_ERROR_CODE
    await this.record(note, 'refused', this.lastCode)
    return null
  }

  async failed(note: ActionNote, error: unknown): Promise<void> {
    this.lastCode = REQUEST_FAILED
    this.#blocked = true
    await this.record(
      { ...note, detail: { ...note.detail, error: messageOf(error) } },
      'error',
      REQUEST_FAILED,
    )
  }

  /** Once per session for each `key`. */
  async skipped(key: string, code: string, note: ActionNote): Promise<void> {
    if (!this.#noted.has(key)) {
      this.#noted.add(key)
      await this.record(note, 'skipped', code)
    }
  }

  async record(
    { kind, reason, detail }: ActionNote,
    outcome: 'ok' | 'refused' | 'skipped' | 'error',
    code: string | null,
  ): Promise<void> {
    await this.#recorder.action({ at: this.#timer.now(), kind, outcome, code, reason, detail })
  }
}
