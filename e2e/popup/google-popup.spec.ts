/**
 * Non-gating Google popup smoke test.
 *
 * This is the only spec that exercises the real `signInWithPopup` relay against
 * the Auth emulator. The relay loads gapi from `https://apis.google.com`, so
 * this project needs network and is deliberately excluded from `npm run e2e`.
 * Run it with `npm run e2e:popup`.
 */
import { expect, test } from '../support/test'
import { signInWithGoogle } from '../setup/google-sign-in'
import { syntheticGoogleIdentity } from '../support/synthetic-account'

test('signs in through the real Google emulator popup', async ({ page }) => {
  const { email } = syntheticGoogleIdentity('popup', 0)

  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })

  await page.goto('/login')
  await signInWithGoogle(page, {
    email,
    displayName: 'E2E Popup',
  })

  await expect(page).toHaveURL(/\/onboarding$/, { timeout: 60_000 })
  await expect(
    page.getByLabel('Jak się nazywasz?', { exact: true }),
  ).toBeVisible({ timeout: 30_000 })
})
