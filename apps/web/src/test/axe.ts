import axe, { type Result, type RunOptions } from 'axe-core'
import { expect } from 'vitest'

/**
 * Rules this runner turns off, each for a reason that holds in jsdom only:
 *
 * - `color-contrast`: jsdom computes no layout and loads no stylesheet, so axe cannot read a text
 *   colour or its background and reports every text as "incomplete". The palette test
 *   (`src/test/colorContrast.test.ts`) checks the contrast of the Tailwind classes instead.
 * - `region`: a component test renders one page or panel without the shell's `<main>` landmark,
 *   so every text would be "outside a landmark" although the app places it inside one.
 */
const RULES_OFF_IN_JSDOM: RunOptions['rules'] = {
  'color-contrast': { enabled: false },
  region: { enabled: false },
}

/**
 * Runs axe on a rendered tree and returns its violations, each as one readable line: the rule,
 * its help text and the HTML of the nodes it names. A test compares the list with `[]`, so a
 * failure prints what to fix.
 *
 * @param container The element to check, usually the `container` that `render` returns.
 * @returns One line per violated rule, empty when there is none.
 */
export async function axeViolations(container: Element): Promise<string[]> {
  const results = await axe.run(container, {
    rules: RULES_OFF_IN_JSDOM,
    resultTypes: ['violations'],
  })
  return results.violations.map(describeViolation)
}

/**
 * Asserts that axe finds no violation in a rendered tree (roadmap item `P8-03`).
 *
 * @param container The element to check.
 */
export async function expectNoAxeViolations(container: Element): Promise<void> {
  expect(await axeViolations(container)).toEqual([])
}

function describeViolation(violation: Result): string {
  const nodes = violation.nodes.map((node) => node.html).join(' | ')
  return `${violation.id}: ${violation.help} (${nodes})`
}
