import { RATE_LIMITED_ERROR_CODE } from '@beltwork/contracts'
import { errorCodeOf, isSuccess, type AnyReply, type SuccessBody } from '../game/view.js'
import { permille } from '../game/units.js'
import type { BotSessionRecorder, Random01, SessionTimer } from '../ports.js'

/** What an action is and why the bot does it, for the records. */
export interface ActionNote {
  readonly kind: string
  readonly reason: string
  readonly detail: Readonly<Record<string, unknown>>
}

/** The error code of an answer of the API that no contract declares, or of a lost connection. */
export const REQUEST_FAILED = 'request_failed'

/** A short text of anything thrown. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Sends the commands of a session and records every one with its outcome. It also makes the
 * mistakes of a profile: an action left out on purpose, as people forget things.
 */
export class Actions {
  /** The error code of the last refused command, or `null` after a success. */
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
   * Whether the API said that this client sends too much or could not be reached. The bot then
   * sends no command until its next look at the station.
   */
  get blocked(): boolean {
    return this.#blocked
  }

  /** Forgets the last failure, at the start of a new look at the station. */
  unblock(): void {
    this.#blocked = false
  }

  /**
   * Sends a command, unless the bot forgets it, and records what became of it.
   *
   * @param options.forgettable `false` for a step that only serves another action, which is the one
   *   to forget.
   * @returns The body of the success, or `null` when the command was left out, refused or failed.
   *   The caller does not try the same again before its next look at the station.
   */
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

  /** Records a request that got no declared answer, and sends nothing more in this look. */
  async failed(note: ActionNote, error: unknown): Promise<void> {
    this.lastCode = REQUEST_FAILED
    this.#blocked = true
    await this.record(
      { ...note, detail: { ...note.detail, error: messageOf(error) } },
      'error',
      REQUEST_FAILED,
    )
  }

  /** Records an action that the bot leaves out for a reason, once per session for each `key`. */
  async skipped(key: string, code: string, note: ActionNote): Promise<void> {
    if (!this.#noted.has(key)) {
      this.#noted.add(key)
      await this.record(note, 'skipped', code)
    }
  }

  /** Writes one record. */
  async record(
    { kind, reason, detail }: ActionNote,
    outcome: 'ok' | 'refused' | 'skipped' | 'error',
    code: string | null,
  ): Promise<void> {
    await this.#recorder.action({ at: this.#timer.now(), kind, outcome, code, reason, detail })
  }
}
