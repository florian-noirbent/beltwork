import { useEffect } from 'react'

const GAME_TITLE = 'Beltwork'

/** The title of a page other than the landing page. */
export function documentTitle(pageName: string): string {
  return `${pageName} - ${GAME_TITLE}`
}

/** Names the browser tab. The game's own title is back when the page closes. */
export function useFullDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title
    return () => {
      document.title = GAME_TITLE
    }
  }, [title])
}

/** Names the browser tab after the page. */
export function useDocumentTitle(pageName: string) {
  useFullDocumentTitle(documentTitle(pageName))
}
