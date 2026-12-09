/**
 * Real Google sign-in flow for the Firebase Auth emulator popup.
 *
 * Used only by the non-gating `popup` project (`e2e/popup/`). The gating
 * `setup` project signs in offline with a synthetic Google credential instead;
 * the popup relay needs gapi from `https://apis.google.com` and is flaky.
 */
import { errors, type Page } from '@playwright/test'

declare global {
  interface Window {
    gapi?: { iframes?: unknown }
  }
}

const AUTH_IFRAME = 'iframe[src*="/emulator/auth/iframe"]'
const RELAY_TIMEOUT_MS = 15_000
const POPUP_STEP_TIMEOUT_MS = 8_000

export interface GoogleAccount {
  email: string
  displayName: string
}

type PopupOutcome = 'closed' | 'navigated' | null

async function waitForAuthRelay(page: Page): Promise<void> {
  const iframe = page.locator(AUTH_IFRAME).first()
  await iframe.waitFor({ state: 'attached', timeout: RELAY_TIMEOUT_MS })
  const handle = await iframe.elementHandle()
  const frame =
    (handle && (await handle.contentFrame())) ??
    page.frames().find((candidate) => candidate.url().includes('/emulator/auth/iframe'))
  if (!frame) {
    throw new Error('Firebase Auth relay iframe was not found on the opener page')
  }

  try {
    await frame.waitForFunction(
      () => Boolean(window.gapi?.iframes),
      undefined,
      { timeout: RELAY_TIMEOUT_MS },
    )
  } catch (error) {
    if (error instanceof errors.TimeoutError) {
      console.warn(
        'Auth relay did not initialize within 15s; submitting the popup once anyway.',
      )
      return
    }
    throw error
  }
}

function settleToOutcome(
  promise: Promise<unknown>,
  outcome: Exclude<PopupOutcome, null>,
): Promise<PopupOutcome> {
  return promise.then(
    () => outcome,
    (error: unknown) => {
      if (error instanceof errors.TimeoutError) {
        return null
      }
      throw error
    },
  )
}

async function settlePopupOutcome(
  page: Page,
  popup: Page,
  timeoutMs: number,
): Promise<PopupOutcome> {
  return Promise.race([
    settleToOutcome(popup.waitForEvent('close', { timeout: timeoutMs }), 'closed'),
    settleToOutcome(
      page.waitForURL((url) => !url.pathname.endsWith('/login'), {
        timeout: timeoutMs,
      }),
      'navigated',
    ),
  ])
}

async function fillEmulatorAccount(
  popup: Page,
  account: GoogleAccount,
): Promise<void> {
  const addAccount = popup.getByRole('button', { name: 'Add new account' })
  await addAccount.waitFor({ state: 'visible', timeout: RELAY_TIMEOUT_MS })
  await addAccount.click()

  await popup.locator('#main-form').waitFor({ state: 'visible' })
  await popup.locator('#email-input').fill(account.email)
  await popup.locator('#display-name-input').fill(account.displayName)
}

async function waitForLoginExit(page: Page, timeoutMs: number): Promise<boolean> {
  try {
    await page.waitForURL((url) => !url.pathname.endsWith('/login'), {
      timeout: timeoutMs,
    })
    return true
  } catch (error) {
    if (error instanceof errors.TimeoutError) {
      return false
    }
    throw error
  }
}

async function submitEmulatorSignIn(page: Page, popup: Page): Promise<void> {
  const outcomePromise = settlePopupOutcome(page, popup, POPUP_STEP_TIMEOUT_MS)
  await popup.locator('#sign-in').click()
  const outcome = await outcomePromise

  if (!outcome && !popup.isClosed()) {
    // The relay can miss the first event if the SDK listener is not ready yet.
    await popup.locator('#sign-in').click()
  }

  if (await waitForLoginExit(page, RELAY_TIMEOUT_MS)) {
    return
  }
  throw new Error(
    'Firebase Auth emulator finished the popup but the opener did not leave ' +
      '/login. The auth relay likely missed the result.',
  )
}

/**
 * Sign in through the real emulator popup and leave the app to redirect.
 *
 * Throws a contextual error when a popup quirk prevents the flow, so the setup
 * projects fail with a clear message instead of a silent bypass.
 */
export async function signInWithGoogle(
  page: Page,
  account: GoogleAccount,
): Promise<void> {
  const googleButton = page.getByRole('button', {
    name: 'Zaloguj się przez Google',
  })
  await googleButton.waitFor({ state: 'visible', timeout: RELAY_TIMEOUT_MS })

  const popupPromise = page.waitForEvent('popup')
  await googleButton.click()

  let popup: Page | undefined
  try {
    popup = await popupPromise
    await popup.waitForLoadState('load')
    await waitForAuthRelay(page)
    await fillEmulatorAccount(popup, account)
    await submitEmulatorSignIn(page, popup)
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
}
