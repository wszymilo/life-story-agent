import { expect, test as setup } from '@playwright/test'
import fs from 'node:fs'
import { AUTH_DIR, ONBOARDING_STATE } from '../support/paths'
import { signInWithGoogle } from './google-sign-in'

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
  await signInWithGoogle(page, { email, displayName })

  // LoginScreen navigates to "/", then the missing profile redirects here.
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 60_000 })
  await expect(
    page.getByLabel('Jak się nazywasz?', { exact: true }),
  ).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(
    () => Boolean(window.localStorage.getItem('firebase_token')),
    undefined,
    { timeout: 15_000 },
  )

  fs.mkdirSync(AUTH_DIR, { recursive: true })
  await page.context().storageState({ path: ONBOARDING_STATE, indexedDB: true })
})
