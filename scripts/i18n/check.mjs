import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { formatter } from '@lingui/format-po'

/**
 * `npm run i18n:check`: fails when `locales/*.po` miss a text of the source or still hold one that
 * is gone, when a text has no translation, or when a translation lacks a value or an element of its
 * text. It leaves the files as they are.
 */

const SOURCE_LANGUAGE = 'en'
const localesDirectory = new URL('../../locales/', import.meta.url)

const files = readdirSync(localesDirectory).filter((file) => file.endsWith('.po'))
const contents = files.map((file) => readFileSync(new URL(file, localesDirectory), 'utf8'))

/** Without the header, which has the time of the extraction. */
const entriesOf = (content) => content.slice(content.indexOf('\n\n'))

/** Such as `{count}`, `{count, plural,` and `<0>`. */
function valuesOf(text) {
  const values = text.match(/\{\s*\w+\s*(?=[},])|<\/?\d+\/?>/g) ?? []
  return [...new Set(values.map((value) => value.replace(/\s/g, '')))].sort().join(' ')
}

const problems = []
try {
  execFileSync('npx', ['lingui', 'extract', '--clean'], { stdio: ['ignore', 'ignore', 'inherit'] })
  files.forEach((file, index) => {
    const extracted = readFileSync(new URL(file, localesDirectory), 'utf8')
    if (entriesOf(extracted) !== entriesOf(contents[index])) {
      problems.push(`${file} is out of date: run npm run i18n:extract`)
    }
  })
} finally {
  files.forEach((file, index) => writeFileSync(new URL(file, localesDirectory), contents[index]))
}

const [source, ...catalogs] = files
  .map((file, index) => {
    const language = file.replace('.po', '')
    const options = { locale: language, sourceLocale: SOURCE_LANGUAGE, filename: file }
    return { file, language, entries: formatter().parse(contents[index], options) }
  })
  .sort((a, b) => Number(b.language === SOURCE_LANGUAGE) - Number(a.language === SOURCE_LANGUAGE))

for (const { file, entries } of catalogs) {
  for (const [id, { translation: text }] of Object.entries(source.entries)) {
    const translation = entries[id]?.translation
    if (!translation) {
      problems.push(`${file} has no translation of "${text}"`)
    } else if (valuesOf(translation) !== valuesOf(text)) {
      problems.push(`${file}: the translation of "${text}" has other values than it`)
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`${files.length} files of texts are complete`)
