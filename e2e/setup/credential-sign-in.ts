/**
 * Shared offline sign-in for the `setup` Playwright project.
 *
 * Signs in through the real Firebase JS SDK with a synthetic Google credential
 * instead of the emulator popup. The popup relay loads gapi from
 * `https://apis.google.com`, which stalls intermittently and makes the gate
 * flaky. Every `apis.google.com` request is aborted here so the gate proves it
 * never depends on that CDN.
 *
 * The real popup stays covered by the non-gating `popup` project; see
 * `e2e/popup/`.
 */
import type { Page } from '@playwright/test'

const APIS_GOOGLE = 'https://apis.google.com/**'

export interface FakeGoogleAccount {
  sub: string
  email: string
  name: string
}

/**
 * Sign in, wait for AuthContext to persist `firebase_token`, then enter the app.
 *
 * Landing on `/` runs the normal routing: an incomplete profile redirects to
 * `/onboarding`, exactly as after a popup sign-in.
 */
export async function signInWithGoogleCredential(
  page: Page,
  account: FakeGoogleAccount,
): Promise<void> {
  await page.context().route(APIS_GOOGLE, (route) => route.abort())

  await page.evaluate(async (claims) => {
    const mod = await import('/e2e/support/fake-google-credential.ts')
    await mod.signInWithFakeGoogleCredential(claims)
  }, account)

  await page.waitForFunction(
    () => Boolean(window.localStorage.getItem('firebase_token')),
    undefined,
    { timeout: 15_000 },
  )

  await page.goto('/')
}
