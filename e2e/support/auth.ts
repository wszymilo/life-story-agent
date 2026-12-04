/**
 * Auth helpers for the E2E suite.
 *
 * The `setup` Playwright project signs in once and persists a per-worker
 * storage state (Firebase auth plus IndexedDB) at `STORYTELLER_STATE`. Specs
 * reuse it; these helpers mint a token for a second Storyteller and read the
 * live ID token from a page. Persisted-state parsing lives in `auth-storage.ts`.
 */
import type { Page } from '@playwright/test'
import { BACKEND_URL } from './api'
import { expectString, isRecord } from './validation'

export {
  getPersistedIdToken,
  getStorytellerStorageState,
  getStorytellerUid,
  getUidFromIdToken,
  readStorytellerMeta,
} from './auth-storage'
export type { StorytellerMeta } from './auth-storage'

const AUTH_EMULATOR_HOST =
  process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'
const FIREBASE_API_KEY = process.env.VITE_FIREBASE_API_KEY ?? 'demo'

export interface SecondStoryteller {
  idToken: string
  email: string
  uid: string
}

async function emulatorRequest(
  action: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const url =
    `http://${AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/` +
    `${action}?key=${FIREBASE_API_KEY}`
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Auth emulator ${action} failed (${response.status}): ${text}`)
  }
  const payload: unknown = await response.json()
  if (!isRecord(payload)) {
    throw new Error(`Auth emulator ${action} returned a non-object payload`)
  }
  return payload
}

/**
 * Create and sign in a second Storyteller through the Auth emulator REST API.
 * Returns an ID token plus its uid, suitable for ownership and 404 tests.
 */
export async function mintSecondStorytellerToken(
  email?: string,
): Promise<SecondStoryteller> {
  const storytellerEmail =
    email ??
    `e2e-second-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}@example.com`
  const password = 'e2e-password-123'

  const signUp = await emulatorRequest('accounts:signUp', {
    email: storytellerEmail,
    password,
    returnSecureToken: true,
  })
  const signIn = await emulatorRequest('accounts:signInWithPassword', {
    email: storytellerEmail,
    password,
    returnSecureToken: true,
  })

  const idToken = signIn.idToken ?? signUp.idToken
  const uid = signIn.localId ?? signUp.localId
  if (typeof idToken !== 'string' || typeof uid !== 'string') {
    throw new Error('Auth emulator did not return an idToken and uid')
  }

  return { idToken, email: storytellerEmail, uid }
}

/** Poll the page until AuthContext has written `firebase_token`. */
export async function getCurrentIdToken(
  page: Page,
  timeoutMs = 15_000,
): Promise<string> {
  await page.waitForFunction(
    () => Boolean(window.localStorage.getItem('firebase_token')),
    undefined,
    { timeout: timeoutMs },
  )
  const token = await page.evaluate(() =>
    window.localStorage.getItem('firebase_token'),
  )
  if (!token) {
    throw new Error('firebase_token did not appear in localStorage')
  }
  return token
}

export interface CurrentUser {
  id: string
  email: string
}

/**
 * Resolve the current Storyteller from the backend. This first authenticated
 * `/auth/me` call implicitly upserts the `users` row in `api/deps.py`.
 */
export async function getCurrentUser(token: string): Promise<CurrentUser> {
  const response = await fetch(`${BACKEND_URL}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`GET /auth/me failed (${response.status}): ${text}`)
  }
  const payload: unknown = await response.json()
  if (!isRecord(payload)) {
    throw new Error('GET /auth/me returned a non-object payload')
  }
  return {
    id: expectString(payload.id, 'GET /auth/me id'),
    email: expectString(payload.email, 'GET /auth/me email'),
  }
}

/** Current Storyteller uid via `GET /auth/me` (also creates the profile row). */
export async function getCurrentUid(token: string): Promise<string> {
  return (await getCurrentUser(token)).id
}
