import { expect, test as setup } from '../support/test'
import fs from 'node:fs'
import {
  AUTH_DIR,
  STORYTELLER_META,
  STORYTELLER_STATE,
} from '../support/paths'
import { signInWithGoogleCredential } from './credential-sign-in'

setup('sign in with Google credential and complete onboarding', async ({ page }, testInfo) => {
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
  await signInWithGoogleCredential(page, {
    sub: `google-${worker}-${suffix}`,
    email,
    name: displayName,
  })

  // Sign-in resolves, the helper enters at "/", and the missing profile
  // redirects to onboarding.
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 60_000 })

  await page.getByLabel('Jak się nazywasz?', { exact: true }).fill(displayName)
  await page.getByRole('button', { name: 'Dalej' }).click()

  await page
    .getByLabel('Kiedy się urodziłeś/aś?', { exact: true })
    .fill(birthDate)
  await page.getByRole('button', { name: 'Dalej' }).click()

  await page
    .getByLabel('Skąd pochodzisz?', { exact: true })
    .selectOption(country)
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
