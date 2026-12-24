/** Bounds the time spent on a long broken answer. */
const MAX_STARTS = 5

/**
 * Accepts what small models get wrong: a code fence, a sentence around the object, a comma before a
 * closing bracket, and an answer that stops in the middle, of which the complete fields are kept.
 */
export function readJsonObject(text: string): Readonly<Record<string, unknown>> | null {
  let start = text.indexOf('{')
  for (let tries = 0; start !== -1 && tries < MAX_STARTS; tries += 1) {
    const value = parseObject(objectText(text.slice(start)))
    if (value !== null) {
      return value
    }
    start = text.indexOf('{', start + 1)
  }
  return null
}

function parseObject(json: string | null): Readonly<Record<string, unknown>> | null {
  try {
    // The text starts with a brace, so what parses is an object.
    return json === null ? null : (JSON.parse(json) as Readonly<Record<string, unknown>>)
  } catch {
    return null
  }
}

/**
 * When the text ends too early, the object ends after its last complete field: half a list would
 * read as a list that the model meant.
 */
function objectText(text: string): string | null {
  let json = ''
  let depth = 0
  let inString = false
  let completeFields: string | null = null
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (inString) {
      json += char
      if (char === '\\') {
        index += 1
        json += text.charAt(index)
      } else if (char === '"') {
        inString = false
      }
      continue
    }
    if (char === '}' || char === ']') {
      json = json.replace(/,\s*$/, '') + char
      depth -= 1
      if (depth === 0) {
        return json
      }
      continue
    }
    if (char === ',' && depth === 1) {
      completeFields = `${json}}`
    }
    if (char === '{' || char === '[') {
      depth += 1
    }
    inString = char === '"'
    json += char
  }
  return completeFields
}
