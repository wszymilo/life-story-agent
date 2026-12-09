/**
 * Hide the Firebase Auth emulator warning banner.
 *
 * The emulator injects `<p class="firebase-emulator-warning">` with
 * `position: fixed; bottom: 0; z-index: 10000`, which covers controls near the
 * bottom of short (mobile) viewports and intercepts their clicks. It is test
 * harness chrome, not product UI, so removing it does not weaken assertions.
 */
import type { Page } from '@playwright/test'

export async function hideEmulatorWarning(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const remove = () => {
      document
        .querySelectorAll('.firebase-emulator-warning')
        .forEach((node) => node.remove())
    }
    new MutationObserver(remove).observe(document, {
      childList: true,
      subtree: true,
    })
    remove()
  })
}
