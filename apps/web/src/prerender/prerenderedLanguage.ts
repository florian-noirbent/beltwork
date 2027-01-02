/** What `build/prerender.ts` reads. Types only, so that the build needs nothing else of the app. */

export type PrerenderedPage = {
  /** Of the router, the same in every language. */
  readonly path: string
  /** Another path with the same content, which search engines should show. */
  readonly canonicalPath: string
  readonly title: string
  readonly description: string
  readonly html: string
}

export type PrerenderedLanguage = {
  readonly language: string
  /** For `og:locale`, such as `fr_FR`. */
  readonly locale: string
  /** With the address of each page in this language. */
  readonly pages: readonly (PrerenderedPage & { readonly address: string })[]
}
