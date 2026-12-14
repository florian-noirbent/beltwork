/**
 * One problem found in the game config: which file, where in it, and what is wrong.
 */
export type GameConfigIssue = {
  /** File name inside `gameconfig/`, such as `buildings.json`. */
  file: string
  /** Location inside the file, as object keys and array indexes. Empty for the whole file. */
  path: readonly PropertyKey[]
  message: string
}

/**
 * Formats an issue path the way it reads in JavaScript: `buildings[4].unlock_prereqs`.
 *
 * @param path Keys and indexes from the root of the file.
 * @returns Dotted path, or `(root)` when the path is empty.
 */
export function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) {
    return '(root)'
  }
  return path
    .map((segment, index) => {
      if (typeof segment === 'number') {
        return `[${segment}]`
      }
      const key = String(segment)
      return index === 0 ? key : `.${key}`
    })
    .join('')
}

/**
 * Formats one issue as `file at path: message`.
 *
 * @param issue Issue to format.
 * @returns One line of text.
 */
export function formatIssue(issue: GameConfigIssue): string {
  const location = issue.path.length === 0 ? '' : ` at ${formatIssuePath(issue.path)}`
  return `${issue.file}${location}: ${issue.message}`
}

/**
 * Formats a list of issues as a readable block, one bullet per issue, sorted by file.
 *
 * @param issues Issues to report.
 * @param source Where the config was read from, such as a directory path.
 * @returns Multi-line message.
 */
export function formatGameConfigIssues(
  issues: readonly GameConfigIssue[],
  source?: string,
): string {
  const where = source === undefined ? '' : ` in ${source}`
  const count = issues.length === 1 ? '1 issue' : `${issues.length} issues`
  const lines = [...issues]
    .sort((left, right) => left.file.localeCompare(right.file))
    .map((issue) => `  - ${formatIssue(issue)}`)
  return [`Invalid game config${where} (${count}):`, ...lines].join('\n')
}

/**
 * Thrown when the game config cannot be loaded. `issues` lists every problem found, not only the
 * first one, and `message` shows them all.
 */
export class GameConfigError extends Error {
  readonly issues: readonly GameConfigIssue[]

  constructor(issues: readonly GameConfigIssue[], source?: string) {
    super(formatGameConfigIssues(issues, source))
    this.name = 'GameConfigError'
    this.issues = issues
  }
}
