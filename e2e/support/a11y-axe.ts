/** Axe-core WCAG gating for one rendered screen. */
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

const BLOCKING_IMPACTS = new Set(['serious', 'critical'])
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

/** Fail when axe reports serious or critical WCAG 2.0/2.1 A or AA violations. */
export async function assertNoSeriousAxeViolations(
  page: Page,
  screenName: string,
): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const blocking = results.violations.filter(
    (violation) => violation.impact && BLOCKING_IMPACTS.has(violation.impact),
  )

  if (blocking.length === 0) return

  const details = blocking
    .map((violation) => {
      const nodes = violation.nodes
        .map((node) => {
          const target = node.target.join(' ')
          const summary = node.failureSummary?.replace(/\s+/g, ' ').trim()
          return `    - ${target}${summary ? `: ${summary}` : ''}`
        })
        .join('\n')
      return `  ${violation.id} [${violation.impact}] ${violation.help}\n${nodes}`
    })
    .join('\n')

  throw new Error(
    `Serious accessibility violations on "${screenName}" (${blocking.length}):\n${details}`,
  )
}
