import type { Page } from '@playwright/test'

/**
 * Chromium reports each refused load, connection or inline code as a console error that names the
 * policy.
 */
export function recordContentSecurityPolicyViolations(page: Page): string[] {
  const violations: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy')) {
      violations.push(message.text())
    }
  })
  return violations
}
