import { useEffect } from 'react'

const GAME_TITLE = 'Beltwork'

/** Names the browser tab after the page. The game's own title is back when the page closes. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} - ${GAME_TITLE}`
    return () => {
      document.title = GAME_TITLE
    }
  }, [title])
}
