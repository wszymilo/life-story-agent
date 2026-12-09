/** Minimum visible text size check for one rendered screen. */
import type { Page } from '@playwright/test'
import { APP_SCOPE, MIN_FONT_PX } from './a11y-limits'

interface SmallText {
  selector: string
  text: string
  fontSize: number
}

/** Fail when any visible text node in the app root is under 18px. */
export async function assertMinimumTextSize(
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
