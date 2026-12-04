/**
 * Auth helpers for the E2E suite.
 *
 * The `setup` Playwright project signs in once and persists a per-worker
 * storage state (Firebase auth plus IndexedDB) at `STORYTELLER_STATE`. Specs
 * reuse it; these helpers only read that state, derive the signed-in uid, mint
 * a token for a second Storyteller, and read the live ID token from a page.
 */
import fs from 'node:fs'
import type { Page } from '@playwright/test'
import { BACKEND_URL } from './api'
import { STORYTELLER_META, STORYTELLER_STATE } from './paths'
import {
  expectString,
  isRecord,
} from './validation'

const AUTH_EMULATOR_HOST =
  process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'
const FIREBASE_API_KEY = process.env.VITE_FIREBASE_API_KEY ?? 'demo'

export interface StorytellerMeta {
  email: string
  displayName: string
  birthDate: string
  country: string
  workerIndex: number
  uid?: string
}

export interface SecondStoryteller {
  idToken: string
  email: string
  uid: string
}

interface StorageItem {
  name: string
  value: string
}

interface StorageOrigin {
  origin: string
  localStorage?: StorageItem[]
}

interface StorageStateFile {
  origins?: StorageOrigin[]
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${label} is not valid JSON`, { cause: error })
  }
}

function parseStorytellerMeta(text: string): StorytellerMeta {
  const value = parseJson(text, 'Storyteller metadata')
  if (!isRecord(value)) {
    throw new Error('Storyteller metadata must be an object')
  }
  const uid = value.uid
  if (uid !== undefined && typeof uid !== 'string') {
    throw new Error('Storyteller metadata uid must be a string when present')
  }
  return {
    email: expectString(value.email, 'Storyteller metadata email'),
    displayName: expectString(value.displayName, 'Storyteller metadata displayName'),
    birthDate: expectString(value.birthDate, 'Storyteller metadata birthDate'),
    country: expectString(value.country, 'Storyteller metadata country'),
    workerIndex: expectNumber(value.workerIndex, 'Storyteller metadata workerIndex'),
    uid,
  }
}

function expectNumber(value: unknown, field: string): number {
  if (typeof value !== 'number') {
    throw new Error(`${field} must be a number`)
  }
  return value
}

function parseStorageItem(value: unknown, label: string): StorageItem {
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object`)
  }
  return {
    name: expectString(value.name, `${label}.name`),
    value: expectString(value.value, `${label}.value`),
  }
}

function parseStorageOrigin(value: unknown, index: number): StorageOrigin {
  const label = `storage state origins[${index}]`
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object`)
  }
  const origin = expectString(value.origin, `${label}.origin`)
  const rawLocalStorage = value.localStorage
  if (rawLocalStorage === undefined) {
    return { origin }
  }
  if (!Array.isArray(rawLocalStorage)) {
    throw new Error(`${label}.localStorage must be an array`)
  }
  return {
    origin,
    localStorage: rawLocalStorage.map((item, itemIndex) =>
      parseStorageItem(item, `${label}.localStorage[${itemIndex}]`),
    ),
  }
}

function parseStorageState(text: string): StorageStateFile {
  const value = parseJson(text, 'Storyteller storage state')
  if (!isRecord(value)) {
    throw new Error('Storyteller storage state must be an object')
  }
  const rawOrigins = value.origins
  if (rawOrigins === undefined) {
    return {}
  }
  if (!Array.isArray(rawOrigins)) {
    throw new Error('Storyteller storage state origins must be an array')
  }
  return {
    origins: rawOrigins.map((origin, index) =>
      parseStorageOrigin(origin, index),
    ),
  }
}

/** Path to the signed-in Storyteller state the setup project wrote. */
export function getStorytellerStorageState(): string {
  if (!fs.existsSync(STORYTELLER_STATE)) {
    throw new Error(
      `Missing ${STORYTELLER_STATE}. Run the Playwright setup project first.`,
    )
  }
  return STORYTELLER_STATE
}

/** Metadata captured by the setup project for the current worker. */
export function readStorytellerMeta(): StorytellerMeta {
  if (!fs.existsSync(STORYTELLER_META)) {
    throw new Error(
      `Missing ${STORYTELLER_META}. Run the Playwright setup project first.`,
    )
  }
  return parseStorytellerMeta(fs.readFileSync(STORYTELLER_META, 'utf8'))
}

function readStorageState(): StorageStateFile {
  getStorytellerStorageState()
  return parseStorageState(fs.readFileSync(STORYTELLER_STATE, 'utf8'))
}

/** Read the persisted `firebase_token` without needing a live page. */
export function getPersistedIdToken(): string | null {
  const state = readStorageState()
  for (const origin of state.origins ?? []) {
    const entry = origin.localStorage?.find(
      (item) => item.name === 'firebase_token',
    )
    if (entry?.value) return entry.value
  }
  return null
}

function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64.padEnd(
    base64.length + ((4 - (base64.length % 4)) % 4),
    '=',
  )
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

function parseIdTokenClaims(payload: string): {
  sub?: string
  user_id?: string
} {
  const value = parseJson(decodeBase64Url(payload), 'ID token payload')
  if (!isRecord(value)) {
    throw new Error('ID token payload must be an object')
  }
  return {
    sub: typeof value.sub === 'string' ? value.sub : undefined,
    user_id: typeof value.user_id === 'string' ? value.user_id : undefined,
  }
}

/** Decode the Firebase uid (`sub`) from an ID token without verifying it. */
export function getUidFromIdToken(idToken: string): string {
  const payload = idToken.split('.')[1]
  if (!payload) {
    throw new Error('Not a JWT: cannot read the uid claim')
  }
  const claims = parseIdTokenClaims(payload)
  const uid = claims.sub ?? claims.user_id
  if (!uid) {
    throw new Error('ID token has no sub/user_id claim')
  }
  return uid
}

/**
 * Resolve the signed-in Storyteller's uid before the app loads, so a known key
 * can be seeded into IndexedDB first.
 */
export function getStorytellerUid(): string {
  const meta = readStorytellerMeta()
  if (meta.uid) return meta.uid
  const token = getPersistedIdToken()
  if (!token) {
    throw new Error(
      'No uid in storyteller meta and no firebase_token in storage state.',
    )
  }
  return getUidFromIdToken(token)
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
