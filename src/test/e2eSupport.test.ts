import { describe, expect, it } from 'vitest'
import {
  decrypt as srcDecrypt,
  encrypt as srcEncrypt,
  importKey as srcImportKey,
} from '../lib/crypto'
import {
  decryptWithKey,
  encryptWithKey,
  generateKnownKey,
} from '../../e2e/support/crypto'
import { uniqueStoryTitle } from '../../e2e/support/api'

const PLAINTEXT = 'Wspomnienie z dzieciństwa w Krakowie.'

describe('E2E crypto support', () => {
  it('generates a base64 key holding 32 raw bytes', () => {
    expect(atob(generateKnownKey()).length).toBe(32)
  })

  it('round-trips plaintext encrypted with the known key', async () => {
    const rawKey = generateKnownKey()
    const ciphertext = await encryptWithKey(PLAINTEXT, rawKey)

    expect(ciphertext).not.toBe(PLAINTEXT)
    expect(await decryptWithKey(ciphertext, rawKey)).toBe(PLAINTEXT)
  })

  it('decrypts ciphertext produced by src/lib/crypto', async () => {
    const rawKey = generateKnownKey()
    const srcKey = await srcImportKey(rawKey)
    const ciphertext = await srcEncrypt(PLAINTEXT, srcKey)

    expect(await decryptWithKey(ciphertext, rawKey)).toBe(PLAINTEXT)
  })

  it('produces ciphertext that src/lib/crypto can decrypt', async () => {
    const rawKey = generateKnownKey()
    const srcKey = await srcImportKey(rawKey)
    const ciphertext = await encryptWithKey(PLAINTEXT, rawKey)

    expect(await srcDecrypt(ciphertext, srcKey)).toBe(PLAINTEXT)
  })
})

describe('E2E unique Story titles', () => {
  it('keeps the requested prefix and differs on every call', () => {
    const first = uniqueStoryTitle('E2E Wspomnienie')
    const second = uniqueStoryTitle('E2E Wspomnienie')

    expect(first).toMatch(/^E2E Wspomnienie /)
    expect(second).toMatch(/^E2E Wspomnienie /)
    expect(first).not.toBe(second)
  })
})
