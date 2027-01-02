import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { LanguageSelector } from '../site/LanguageSelector'
import { stationSectionTitleClassName, stationSectionWrapperClassName } from '../styles'

/** Kept on this device, like the sound. */
export function LanguageSettings() {
  return (
    <section aria-label={t`Language`} className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>
        <Trans>Language</Trans>
      </h2>
      <LanguageSelector />
    </section>
  )
}
