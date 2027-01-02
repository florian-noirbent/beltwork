import { i18n } from '@lingui/core'
import type { TransProps } from '@lingui/react'
import { TransNoContext } from '@lingui/react/server'

const lingui = { i18n }

/**
 * What a `<Trans>` of `@lingui/react/macro` becomes (`lingui.config.ts`). It reads the language of
 * the page directly, with no provider: changing the language loads the page again.
 */
export function Trans(props: TransProps) {
  return <TransNoContext {...props} lingui={lingui} />
}
