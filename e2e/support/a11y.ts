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
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

const MIN_FONT_PX = 18
const MIN_TARGET_PX = 48
const ROUNDING_TOLERANCE_PX = 1
const APP_SCOPE = '#root'
const BLOCKING_IMPACTS = new Set(['serious', 'critical'])
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

interface SmallText {
  selector: string
  text: string
  fontSize: number
}

interface SmallTarget {
  selector: string
  tag: string
  name: string
  width: number
  height: number
}

/** Run every accessibility assertion for one named screen. */
export async function scanScreen(page: Page, screenName: string): Promise<void> {
  await assertNoSeriousAxeViolations(page, screenName)
  await assertMinimumTextSize(page, screenName)
  await assertMinimumTouchTargets(page, screenName)
}

async function assertNoSeriousAxeViolations(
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

async function assertMinimumTextSize(
  page: Page,
  screenName: string,
): Promise<void> {
  const tooSmall = await page.evaluate(
    ({ scope, minimum }) => {
      const root = document.querySelector(scope)
      if (!root) {
        throw new Error(`Accessibility scope ${scope} was not found`)
      }

      const excludedTags = new Set([
        'option',
        'script',
        'style',
        'noscript',
        'template',
        'svg',
        'path',
      ])

      function describe(element: Element): string {
        const tag = element.tagName.toLowerCase()
        const id = element.id ? `#${element.id}` : ''
        const testId = element.getAttribute('data-testid')
        const testIdPart = testId ? `[data-testid="${testId}"]` : ''
        const classes = (element.getAttribute('class') ?? '')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 3)
          .map((name) => `.${name}`)
          .join('')
        return `${tag}${id}${testIdPart}${classes}`
      }

      function isHidden(element: Element): boolean {
        let current: Element | null = element
        while (current) {
          if (current.getAttribute('aria-hidden') === 'true') return true
          const style = getComputedStyle(current)
          if (style.display === 'none' || style.visibility === 'hidden') {
            return true
          }
          current = current.parentElement
        }
        const rect = element.getBoundingClientRect()
        return rect.width === 0 || rect.height === 0
      }

      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const seen = new Set<Element>()
      const failures: SmallText[] = []
      let node = walker.nextNode()

      while (node) {
        const text = node.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        const element = node.parentElement
        if (text && element && !seen.has(element)) {
          seen.add(element)
          const excluded = excludedTags.has(element.tagName.toLowerCase())
          if (!excluded && !isHidden(element)) {
            const fontSize = Number.parseFloat(
              getComputedStyle(element).fontSize,
            )
            if (Number.isFinite(fontSize) && fontSize < minimum) {
              failures.push({
                selector: describe(element),
                text: text.slice(0, 60),
                fontSize,
              })
            }
          }
        }
        node = walker.nextNode()
      }

      return failures
    },
    { scope: APP_SCOPE, minimum: MIN_FONT_PX },
  )

  if (tooSmall.length === 0) return

  const details = tooSmall
    .map(
      (item) =>
        `  - ${item.selector} "${item.text}" is ${item.fontSize}px, expected at least ${MIN_FONT_PX}px`,
    )
    .join('\n')

  throw new Error(
    `Text smaller than ${MIN_FONT_PX}px on "${screenName}" (${tooSmall.length}):\n${details}`,
  )
}

async function assertMinimumTouchTargets(
  page: Page,
  screenName: string,
): Promise<void> {
  const tooSmall = await page.evaluate(
    ({ scope, minimum, tolerance }) => {
      const root = document.querySelector(scope)
      if (!root) {
        throw new Error(`Accessibility scope ${scope} was not found`)
      }

      const selector = [
        'button',
        'a[href]',
        'input',
        'select',
        'textarea',
        '[role="button"]',
      ].join(',')

      function describe(element: Element): string {
        const tag = element.tagName.toLowerCase()
        const id = element.id ? `#${element.id}` : ''
        const testId = element.getAttribute('data-testid')
        const testIdPart = testId ? `[data-testid="${testId}"]` : ''
        return `${tag}${id}${testIdPart}`
      }

      function accessibleName(element: Element): string {
        const ariaLabel = element.getAttribute('aria-label')?.trim()
        if (ariaLabel) return ariaLabel

        const labelledBy = element.getAttribute('aria-labelledby')
        if (labelledBy) {
          const text = labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
            .filter(Boolean)
            .join(' ')
          if (text) return text
        }

        if (element instanceof HTMLInputElement) {
          if (element.type === 'hidden') return ''
          return (
            element.getAttribute('title') ||
            element.getAttribute('placeholder') ||
            element.value ||
            element.name ||
            element.type
          )
        }
        if (
          element instanceof HTMLSelectElement ||
          element instanceof HTMLTextAreaElement
        ) {
          return (
            element.getAttribute('title') ||
            element.getAttribute('placeholder') ||
            element.name ||
            element.tagName.toLowerCase()
          )
        }

        const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        if (text) return text.slice(0, 60)
        return (
          element.getAttribute('title') ||
          element.getAttribute('name') ||
          element.tagName.toLowerCase()
        )
      }

      function isHidden(element: Element): boolean {
        if (
          element instanceof HTMLInputElement &&
          element.type === 'hidden'
        ) {
          return true
        }
        let current: Element | null = element
        while (current) {
          if (current.getAttribute('aria-hidden') === 'true') return true
          const style = getComputedStyle(current)
          if (style.display === 'none' || style.visibility === 'hidden') {
            return true
          }
          current = current.parentElement
        }
        const rect = element.getBoundingClientRect()
        return rect.width === 0 || rect.height === 0
      }

      const failures: SmallTarget[] = []
      for (const element of Array.from(root.querySelectorAll(selector))) {
        if (isHidden(element)) continue
        const rect = element.getBoundingClientRect()
        if (
          rect.width < minimum - tolerance ||
          rect.height < minimum - tolerance
        ) {
          failures.push({
            selector: describe(element),
            tag: element.tagName.toLowerCase(),
            name: accessibleName(element),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          })
        }
      }
      return failures
    },
    {
      scope: APP_SCOPE,
      minimum: MIN_TARGET_PX,
      tolerance: ROUNDING_TOLERANCE_PX,
    },
  )

  if (tooSmall.length === 0) return

  const details = tooSmall
    .map(
      (item) =>
        `  - ${item.tag} "${item.name}" (${item.selector}) is ${item.width}x${item.height}px, expected at least ${MIN_TARGET_PX}x${MIN_TARGET_PX}px`,
    )
    .join('\n')

  throw new Error(
    `Touch targets smaller than ${MIN_TARGET_PX}x${MIN_TARGET_PX}px on "${screenName}" (${tooSmall.length}):\n${details}`,
  )
}
