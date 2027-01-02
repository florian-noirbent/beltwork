import { t } from '@lingui/core/macro'
import { LANGUAGES } from '@beltwork/contracts'
import { useLocation } from 'react-router-dom'
import { LANGUAGE_DETAILS, localizedPath, rememberChosenLanguage } from '../../i18n/languages'
import { pageLanguage } from '../../i18n/pageLanguage'

/**
 * A link to this page in each language. They are plain links that load the page again: its texts are
 * read once, when it starts, and a search engine finds the other languages through them.
 */
export function LanguageSelector({ className = '' }: { className?: string }) {
  const { pathname, search, hash } = useLocation()
  const current = pageLanguage()

  return (
    <nav aria-label={t`Language`} className={className}>
      <ul className="m-0 -mx-2.5 flex list-none p-0 text-sm">
        {LANGUAGES.map((language) => (
          <li key={language}>
            <a
              href={`${localizedPath(language, pathname)}${search}${hash}`}
              hrefLang={language}
              lang={language}
              aria-current={language === current ? 'true' : undefined}
              onClick={() => rememberChosenLanguage(language)}
              // The middle button opens a new tab.
              onAuxClick={({ button }) => {
                if (button === 1) {
                  rememberChosenLanguage(language)
                }
              }}
              className="inline-flex min-h-11 items-center px-2.5 text-slate-300 transition-colors hover:text-slate-50 aria-[current=true]:text-sky-200 aria-[current=true]:underline aria-[current=true]:underline-offset-4"
            >
              {LANGUAGE_DETAILS[language].name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
