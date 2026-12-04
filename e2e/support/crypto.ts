/**
 * AES-256-GCM helpers shared by the E2E suite.
 *
 * The wire format matches `src/lib/crypto.ts`: base64(iv[12] || ciphertext ||
 * 16-byte auth tag). Keys are base64-encoded raw 32-byte values, the same shape
 * stored in IndexedDB by `src/lib/keyStore.ts`.
 *
 * These helpers are safe to import from Vitest: the Playwright import is
 * type-only and is erased at runtime.
 */
import type { Page } from '@playwright/test'

const IV_LENGTH = 12
const KEY_LENGTH = 32
const DB_NAME = 'life-story-crypto'
const STORE_NAME = 'keys'
const DB_VERSION = 1

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

async function importRawKey(rawKey: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    base64ToBytes(rawKey),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Generate a base64 raw AES-256 key the app can store and reuse. */
export function generateKnownKey(): string {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(KEY_LENGTH)))
}

/** Encrypt plaintext with a base64 raw key using AES-256-GCM. */
export async function encryptWithKey(
  plaintext: string,
  rawKey: string,
): Promise<string> {
  const key = await importRawKey(rawKey)
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext),
  )

  const combined = new Uint8Array(iv.byteLength + ciphertext.byteLength)
  combined.set(iv, 0)
  combined.set(new Uint8Array(ciphertext), iv.byteLength)
  return bytesToBase64(combined)
}

/** Decrypt a base64 AES-256-GCM ciphertext; throws when the key is wrong. */
export async function decryptWithKey(
  ciphertext: string,
  rawKey: string,
): Promise<string> {
  const key = await importRawKey(rawKey)
  const combined = base64ToBytes(ciphertext)
  const iv = combined.slice(0, IV_LENGTH)
  const data = combined.slice(IV_LENGTH)

  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    data,
  )
  return new TextDecoder().decode(plaintext)
}

/**
 * Write a known raw key into the app's IndexedDB (`life-story-crypto` / `keys`)
 * under the signed-in Firebase uid.
 *
 * Order matters: the app key is loaded by `useEncryption` on mount. Navigate to
 * `/login` first (public, and it does not redirect an authenticated user), seed
 * the key, then navigate to `/`. If the app loads first it keeps whatever key
 * setup generated instead of this known key.
 */
export async function seedKeyInIndexedDB(
  page: Page,
  uid: string,
  rawKey: string,
): Promise<void> {
  await page.evaluate(
    ({ dbName, storeName, version, userId, key }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(dbName, version)
        request.onerror = () => reject(request.error)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName)
          }
        }
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction(storeName, 'readwrite')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
          tx.objectStore(storeName).put(key, userId)
        }
      }),
    {
      dbName: DB_NAME,
      storeName: STORE_NAME,
      version: DB_VERSION,
      userId: uid,
      key: rawKey,
    },
  )
}
