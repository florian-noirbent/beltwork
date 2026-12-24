export type LanguageModelOptions = {
  readonly model: string
  /** `undefined` for the provider's own. */
  readonly baseUrl: string | undefined
  readonly apiKey: string | undefined
  /** Of one attempt. */
  readonly timeoutMs: number
  /** For tests. */
  readonly fetch?: typeof globalThis.fetch
}
