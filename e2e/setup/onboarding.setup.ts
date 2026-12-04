import { expect, test as setup, type Page } from '@playwright/test'
import fs from 'node:fs'
import { AUTH_DIR, ONBOARDING_STATE } from '../support/paths'

async function waitForAuthRelay(page: Page): Promise<void> {
  const iframe = page.locator('iframe[src*="/emulator/auth/iframe"]').first()
  await iframe.waitFor({ state: 'attached', timeout: 15_000 })
  const handle = await iframe.elementHandle()
  const frame =
    (handle && (await handle.contentFrame())) ??
    page.frames().find((candidate) => candidate.url().includes('/emulator/auth/iframe'))
  if (!frame) return
  await frame
    .waitForFunction(
      () => Boolean((window as unknown as { gapi?: { iframes?: unknown } }).gapi?.iframes),
      undefined,
      { timeout: 15_000 },
    )
    .catch(() => undefined)
}

/**
 * Sign in a Storyteller through the real Google emulator popup and stop at
 * `/onboarding`, leaving the profile incomplete. Specs that scan onboarding
 * reuse the persisted state instead of completing the profile.
 */
setup('sign in with Google and stay on onboarding', async ({ page }, testInfo) => {
  const worker = testInfo.workerIndex
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const email = `e2e-onboarding-${worker}-${suffix}@example.com`
  const displayName = 'E2E Onboarding'

  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })

  await page.goto('/login')
  const googleButton = page.getByRole('button', {
    name: 'Zaloguj się przez Google',
  })
  await expect(googleButton).toBeVisible()

  const popupPromise = page.waitForEvent('popup')
  await googleButton.click()

  let popup
  try {
    popup = await popupPromise
    await popup.waitForLoadState('load')

    // The emulator relays the result to a gapi-based Auth SDK iframe on the
    // opener. Wait for that relay to initialize before submitting the popup.
    await waitForAuthRelay(page)

    const addAccount = popup.getByRole('button', { name: 'Add new account' })
    await addAccount.waitFor({ state: 'visible', timeout: 15_000 })
    await addAccount.click()

    await popup.locator('#main-form').waitFor({ state: 'visible' })
    await popup.locator('#email-input').fill(email)
    await popup.locator('#display-name-input').fill(displayName)

    const navigated = page
      .waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 8_000 })
      .catch(() => null)
    await popup.locator('#sign-in').click()
    const outcome = await Promise.race([
      popup
        .waitForEvent('close', { timeout: 8_000 })
        .then(() => 'closed' as const)
        .catch(() => null),
      navigated.then((result) => (result ? ('navigated' as const) : null)),
    ])
    if (!outcome && !popup.isClosed()) {
      await popup.locator('#sign-in').click().catch(() => undefined)
    }
  } catch (error) {
    throw new Error(
      'Could not complete Google sign-in in the Firebase Auth emulator popup. ' +
        `Popup URL: ${popup?.url() ?? 'n/a'}. ` +
        'The emulator chooser should expose an "Add new account" button, then ' +
        '#email-input, #display-name-input, and #sign-in. ' +
        `Original error: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }

  // LoginScreen navigates to "/", then the missing profile redirects here.
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 60_000 })
  await expect(page.locator('input[name="name"]')).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(
    () => Boolean(window.localStorage.getItem('firebase_token')),
    undefined,
    { timeout: 15_000 },
  )

  fs.mkdirSync(AUTH_DIR, { recursive: true })
  await page.context().storageState({ path: ONBOARDING_STATE, indexedDB: true })
})
