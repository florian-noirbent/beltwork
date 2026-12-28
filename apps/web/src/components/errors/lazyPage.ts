import { type ComponentType, lazy } from 'react'

/** The code of a page could not be downloaded. Only a reload of the page recovers from it. */
export class PageLoadError extends Error {
  constructor(cause: unknown) {
    super('The code of the page could not be loaded.', { cause })
    this.name = 'PageLoadError'
  }
}

/**
 * A component whose code is a chunk of its own, downloaded when it first renders or is preloaded.
 *
 * React keeps a failed import for good, and so do some browsers, so a failure is thrown to the
 * error boundary as a `PageLoadError`, which makes it offer a reload.
 */
export function lazyPage<Props = object>(load: () => Promise<ComponentType<Props>>) {
  let loading: Promise<{ default: ComponentType<Props> }> | null = null

  function loadOnce() {
    loading ??= load().then(
      (component) => ({ default: component }),
      (error: unknown) => {
        loading = null
        throw new PageLoadError(error)
      },
    )
    return loading
  }

  return {
    Component: lazy(loadOnce),
    preload: () => {
      loadOnce().catch(() => undefined)
    },
  }
}
