import { expect, test as setup } from '../support/test'
import fs from 'node:fs'
import { AUTH_DIR, ONBOARDING_STATE } from '../support/paths'
import { signInWithGoogleCredential } from './credential-sign-in'
import { syntheticGoogleIdentity } from '../support/synthetic-account'

/**
 * Sign in a Storyteller with the offline Google credential and stop at
 * `/onboarding`, leaving the profile incomplete. Specs that scan onboarding
 * reuse the persisted state instead of completing the profile.
 */
setup('sign in with Google credential and stay on onboarding', async ({ page }, testInfo) => {
  const worker = testInfo.workerIndex
  const identity = syntheticGoogleIdentity('onboarding', worker)
  const displayName = 'E2E Onboarding'

  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })

  await page.goto('/login')
  await signInWithGoogleCredential(page, { ...identity, name: displayName })

  // The helper enters at "/", then the missing profile redirects here.
  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 60_000 })
  await expect(
    page.getByLabel('Jak się nazywasz?', { exact: true }),
  ).toBeVisible({ timeout: 30_000 })

  fs.mkdirSync(AUTH_DIR, { recursive: true })
  await page.context().storageState({ path: ONBOARDING_STATE, indexedDB: true })
})
