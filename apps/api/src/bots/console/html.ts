/** A piece of HTML that is safe to send: built by `html`, or escaped. */
export class Html {
  constructor(readonly text: string) {}
}

/** What an `html` template takes: text is escaped, `Html` is kept, lists are joined. */
export type HtmlValue = Html | string | number | null | readonly Html[]

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function render(value: HtmlValue): string {
  if (value instanceof Html) {
    return value.text
  }
  if (value === null) {
    return ''
  }
  if (typeof value === 'object') {
    return value.map((item) => item.text).join('')
  }
  return String(value).replace(/[&<>"']/g, (character) => ENTITIES[character] ?? character)
}

/**
 * Template tag that escapes every value put into it. The console shows prompts, model answers and
 * chat of players, so nothing reaches a page without it.
 */
export function html(strings: TemplateStringsArray, ...values: readonly HtmlValue[]): Html {
  return new Html(
    strings.reduce((text, part, index) => {
      const value = values[index]
      return text + part + (value === undefined ? '' : render(value))
    }, ''),
  )
}
