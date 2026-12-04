import { expect, test as setup, type Page } from '@playwright/test'
import fs from 'node:fs'
import {
  AUTH_DIR,
  STORYTELLER_META,
  STORYTELLER_STATE,
} from '../support/paths'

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

setup('sign in with Google and complete onboarding', async ({ page }, testInfo) => {
  const worker = testInfo.workerIndex
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const email = `e2e-storyteller-${worker}-${suffix}@example.com`
  const displayName = 'E2E Storyteller'
  const birthDate = '1945-05-08'
  const country = 'Poland'

  // Polish is the product default. Seed it before the app boots so role names
  // match src/i18n/locales/pl.json regardless of navigator detection.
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

    // The Auth emulator opens its provider chooser. With a fresh emulator only
    // "Add new account" is present; always use it for the per-worker identity.
    const addAccount = popup.getByRole('button', { name: 'Add new account' })
    await addAccount.waitFor({ state: 'visible', timeout: 15_000 })
    await addAccount.click()

    await popup.locator('#main-form').waitFor({ state: 'visible' })
    await popup.locator('#email-input').fill(email)
    await popup.locator('#display-name-input').fill(displayName)

    // The relay frame can miss the first event if the SDK listener is not ready.
    // Submit, then retry once if neither the popup closes nor the app navigates.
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

  // Sign-in resolves, LoginScreen navigates to "/", and the missing profile
  // redirects to onboarding.
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 60_000 })

  await page.locator('input[name="name"]').fill(displayName)
  await page.getByRole('button', { name: 'Dalej' }).click()

  await page.locator('input[name="birthDate"]').fill(birthDate)
  await page.getByRole('button', { name: 'Dalej' }).click()

  await page.locator('select[name="country"]').selectOption(country)
  await page.getByRole('button', { name: 'Zapisz' }).click()

  await expect(page).toHaveURL('http://localhost:5173/', { timeout: 45_000 })
  await expect(page.getByRole('button', { name: 'Wyloguj' })).toBeVisible()

  // Wait for useEncryption to persist the per-user key so the IndexedDB
  // snapshot reused by later specs contains both Firebase auth and the key.
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const request = indexedDB.open('life-story-crypto')
        request.onerror = () => resolve(false)
        request.onsuccess = () => {
          const db = request.result
          if (!db.objectStoreNames.contains('keys')) {
            db.close()
            resolve(false)
            return
          }
          const tx = db.transaction('keys', 'readonly')
          const count = tx.objectStore('keys').count()
          count.onsuccess = () => {
            const found = count.result > 0
            db.close()
            resolve(found)
          }
          count.onerror = () => {
            db.close()
            resolve(false)
          }
        }
      }),
    undefined,
    { timeout: 15_000 },
  )

  fs.mkdirSync(AUTH_DIR, { recursive: true })
  await page.context().storageState({ path: STORYTELLER_STATE, indexedDB: true })
  fs.writeFileSync(
    STORYTELLER_META,
    JSON.stringify(
      { email, displayName, birthDate, country, workerIndex: worker },
      null,
      2,
    ),
  )
})
