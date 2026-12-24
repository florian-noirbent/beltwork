export type GameConfigIssue = {
  file: string
  /** Empty for the whole file. */
  path: readonly PropertyKey[]
  message: string
}

/** As JavaScript reads it: `buildings[4].unlock_prereqs`. */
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

/** `file at path: message` */
export function formatIssue(issue: GameConfigIssue): string {
  const location = issue.path.length === 0 ? '' : ` at ${formatIssuePath(issue.path)}`
  return `${issue.file}${location}: ${issue.message}`
}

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

/** `issues` lists every problem found, not only the first one. */
export class GameConfigError extends Error {
  readonly issues: readonly GameConfigIssue[]

  constructor(issues: readonly GameConfigIssue[], source?: string) {
    super(formatGameConfigIssues(issues, source))
    this.name = 'GameConfigError'
    this.issues = issues
  }
}
