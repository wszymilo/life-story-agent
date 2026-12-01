import { describe, it, expect } from 'vitest'
import { generateKey, encrypt, decrypt, exportKey, importKey } from './crypto'

describe('crypto utilities', () => {
  it('roundtrip encrypt and decrypt', async () => {
    const key = await generateKey()
    const plaintext = 'Hello, this is a secret message for my mother!'

    const ciphertext = await encrypt(plaintext, key)
    const decrypted = await decrypt(ciphertext, key)

    expect(decrypted).toBe(plaintext)
  })

  it('produces different ciphertext for same plaintext (random IV)', async () => {
    const key = await generateKey()
    const plaintext = 'Same text'

    const ciphertext1 = await encrypt(plaintext, key)
    const ciphertext2 = await encrypt(plaintext, key)

    expect(ciphertext1).not.toBe(ciphertext2)
  })

  it('roundtrip key export and import', async () => {
    const key = await generateKey()
    const raw = await exportKey(key)
    const imported = await importKey(raw)

    const plaintext = 'Test with imported key'
    const ciphertext = await encrypt(plaintext, key)
    const decrypted = await decrypt(ciphertext, imported)

    expect(decrypted).toBe(plaintext)
  })

  it('handles empty string', async () => {
    const key = await generateKey()
    const plaintext = ''

    const ciphertext = await encrypt(plaintext, key)
    const decrypted = await decrypt(ciphertext, key)

    expect(decrypted).toBe(plaintext)
  })

  it('handles unicode and polish characters', async () => {
    const key = await generateKey()
    const plaintext = 'Moja mama mieszkała w Warszawie podczas wojny. Żółć!'

    const ciphertext = await encrypt(plaintext, key)
    const decrypted = await decrypt(ciphertext, key)

    expect(decrypted).toBe(plaintext)
  })

  it('returns plaintext unchanged on invalid ciphertext', async () => {
    const key = await generateKey()
    const result = await decrypt('invalid', key)
    expect(result).toBe('invalid')
  })

  it('returns tampered ciphertext unchanged', async () => {
    const key = await generateKey()
    const ciphertext = await encrypt('secret', key)

    // Tamper with the last character
    const tampered = ciphertext.slice(0, -1) + 'X'

    const result = await decrypt(tampered, key)
    expect(result).toBe(tampered)
  })

  it('returns plaintext meta-story title unchanged', async () => {
    const key = await generateKey()
    const metaTitle = 'Threads of Resilience: A Journey of Storytelling'

    const result = await decrypt(metaTitle, key)
    expect(result).toBe(metaTitle)
  })

  it('encrypts before attach so the ciphertext carries no plaintext', async () => {
    const key = await generateKey()
    const plaintext = 'Moje wspomnienia z Warszawy w 1944 roku'

    const ciphertext = await encrypt(plaintext, key)

    expect(ciphertext).not.toContain(plaintext)
    expect(ciphertext).not.toBe(plaintext)
    expect(await decrypt(ciphertext, key)).toBe(plaintext)
  })

  it('does not reveal plaintext when decrypting with a different key', async () => {
    const encryptionKey = await generateKey()
    const wrongKey = await generateKey()
    const plaintext = 'Tajne wspomnienia'

    const ciphertext = await encrypt(plaintext, encryptionKey)
    const result = await decrypt(ciphertext, wrongKey)

    expect(result).not.toBe(plaintext)
    expect(result).toBe(ciphertext)
  })
})
