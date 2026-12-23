/**
 * Reads the JSON object of a model's answer. It accepts what small models get wrong around and
 * inside it: a code fence, a sentence before or after, a comma before a closing bracket, and an
 * answer that stops in the middle, of which it keeps the fields that are complete.
 *
 * @returns The object, or `null` when the text holds none.
 */
export function readJsonObject(text: string): Readonly<Record<string, unknown>> | null {
  const start = text.indexOf('{')
  const json = start === -1 ? null : objectText(text.slice(start))
  if (json === null) {
    return null
  }
  try {
    const value: unknown = JSON.parse(json)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Readonly<Record<string, unknown>>)
      : null
  } catch {
    return null
  }
}

/**
 * The object that a text starts with, without commas before a closing bracket. When the text ends
 * before the object does, the object ends after its last complete field: half a list would read as
 * a list that the model meant.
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
