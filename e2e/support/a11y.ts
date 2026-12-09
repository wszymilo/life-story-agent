/**
 * Shared accessibility assertions for the E2E suite.
 *
 * `scanScreen` runs three checks against the rendered app root (`#root`):
 *
 * 1. axe-core with the WCAG 2.0/2.1 A and AA tags. Serious and critical
 *    violations fail the screen.
 * 2. Every visible text node is at least 18px. The scan walks text nodes so a
 *    styled child span is judged on its own size, and skips `<option>`,
 *    `aria-hidden`, and display/visibility-hidden content.
 * 3. Every visible interactive target (`button`, `a[href]`, form controls, and
 *    `[role=button]`) is at least 48x48px, allowing 1px for rounding.
 *
 * The scope is the app root, so browser and Playwright chrome are excluded by
 * construction while the product TopBar and content are still covered.
 */
import type { Page } from '@playwright/test'
import { assertNoSeriousAxeViolations } from './a11y-axe'
import { assertMinimumTextSize } from './a11y-text'
import { assertMinimumTouchTargets } from './a11y-targets'

/** Run every accessibility assertion for one named screen. */
export async function scanScreen(page: Page, screenName: string): Promise<void> {
  await assertNoSeriousAxeViolations(page, screenName)
  await assertMinimumTextSize(page, screenName)
  await assertMinimumTouchTargets(page, screenName)
}
