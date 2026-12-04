/**
 * Persisted Storyteller storage-state helpers.
 *
 * The `setup` Playwright project signs in once and writes the browser storage
 * state and a small metadata sidecar. These helpers only read and validate that
 * state; they never perform sign-in.
 */
import fs from 'node:fs'
import { STORYTELLER_META, STORYTELLER_STATE } from './paths'
import { expectNumber, expectString, isRecord } from './validation'

export interface StorytellerMeta {
  email: string
  displayName: string
  birthDate: string
  country: string
  workerIndex: number
  uid?: string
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

function readStorageState(): StorageStateFile {
  getStorytellerStorageState()
  return parseStorageState(fs.readFileSync(STORYTELLER_STATE, 'utf8'))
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
