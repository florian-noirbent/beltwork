/** What an adapter needs to call a model. */
export type LanguageModelOptions = {
  readonly model: string
  /** The endpoint, or `undefined` for the provider's own. */
  readonly baseUrl: string | undefined
  readonly apiKey: string | undefined
  /** How long one attempt of a call may take. */
  readonly timeoutMs: number
  /** Replaces the global `fetch`, in tests. */
  readonly fetch?: typeof globalThis.fetch
}
