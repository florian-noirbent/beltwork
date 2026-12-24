import axe, { type Result, type RunOptions } from 'axe-core'
import { expect } from 'vitest'

/**
 * Rules turned off for a reason that holds in jsdom only:
 *
 * - `color-contrast`: jsdom loads no stylesheet. `src/test/colorContrast.test.ts` checks the
 *   Tailwind classes instead.
 * - `region`: a component test renders without the shell's `<main>` landmark.
 */
const RULES_OFF_IN_JSDOM: RunOptions['rules'] = {
  'color-contrast': { enabled: false },
  region: { enabled: false },
}

/** Each as one readable line: the rule, its help text and the HTML of the nodes it names. */
async function axeViolations(container: Element): Promise<string[]> {
  const results = await axe.run(container, {
    rules: RULES_OFF_IN_JSDOM,
    resultTypes: ['violations'],
  })
  return results.violations.map(describeViolation)
}

export async function expectNoAxeViolations(container: Element): Promise<void> {
  expect(await axeViolations(container)).toEqual([])
}

function describeViolation(violation: Result): string {
  const nodes = violation.nodes.map((node) => node.html).join(' | ')
  return `${violation.id}: ${violation.help} (${nodes})`
}
