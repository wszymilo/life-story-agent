import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { getKey, setKey } from './keyStore'

interface FakeRequest {
  result?: unknown
  error: unknown
  onsuccess: (() => void) | null
  onerror: (() => void) | null
  onupgradeneeded: (() => void) | null
}

function createFakeIndexedDB(): IDBFactory {
  const values = new Map<string, string>()

  function schedule(tx: { oncomplete: (() => void) | null }, produce: () => unknown): FakeRequest {
    const request: FakeRequest = {
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    }
    queueMicrotask(() => {
      request.result = produce()
      request.onsuccess?.()
      tx.oncomplete?.()
    })
    return request
  }

  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => undefined,
    close: () => undefined,
    transaction: () => {
      const tx = { oncomplete: null as (() => void) | null }
      return {
        get oncomplete() {
          return tx.oncomplete
        },
        set oncomplete(handler: (() => void) | null) {
          tx.oncomplete = handler
        },
        objectStore: () => ({
          get: (key: string) => schedule(tx, () => values.get(key)),
          put: (value: string, key: string) =>
            schedule(tx, () => {
              values.set(key, value)
              return key
            }),
        }),
      }
    },
  }

  return {
    open: () => {
      const request: FakeRequest = {
        result: database,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      }
      queueMicrotask(() => {
        request.onupgradeneeded?.()
        request.onsuccess?.()
      })
      return request
    },
  } as unknown as IDBFactory
}

describe('key store', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', createFakeIndexedDB())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('stores and retrieves the raw key per Storyteller', async () => {
    await setKey('storyteller-1', 'raw-key-1')
    await setKey('storyteller-2', 'raw-key-2')

    await expect(getKey('storyteller-1')).resolves.toBe('raw-key-1')
    await expect(getKey('storyteller-2')).resolves.toBe('raw-key-2')
  })

  it('returns null when no key has been stored for the Storyteller', async () => {
    await expect(getKey('unknown-storyteller')).resolves.toBeNull()
  })
})
