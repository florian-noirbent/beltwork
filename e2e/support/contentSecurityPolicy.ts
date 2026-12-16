import type { Page } from '@playwright/test'

/**
 * Starts recording the Content-Security-Policy violations the browser reports on a page. Chromium
 * reports each refused load, connection or inline code as a console error that names the policy,
 * so the list keeps them across every navigation and reload of the page.
 *
 * @param page The page to watch, before it opens the app.
 * @returns The list the violations are added to, as the browser reports them.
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
