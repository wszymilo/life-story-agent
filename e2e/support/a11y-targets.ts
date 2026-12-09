/** Minimum touch-target size check for one rendered screen. */
import type { Page } from '@playwright/test'
import {
  APP_SCOPE,
  MIN_TARGET_PX,
  ROUNDING_TOLERANCE_PX,
} from './a11y-limits'

interface SmallTarget {
  selector: string
  tag: string
  name: string
  width: number
  height: number
}

/** Fail when any visible interactive target in the app root is under 48x48px. */
export async function assertMinimumTouchTargets(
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
