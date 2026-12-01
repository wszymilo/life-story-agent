import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  addRecording,
  attachNarrative,
  completeEvent,
  createEvent,
  generateMetaStory,
  retryTranscribe,
  updateEvent,
  updateRecordingTranscript,
} from './events'
import { encrypt, exportKey, generateKey } from '../lib/crypto'
import { createFetchMock, mockFetch } from '../test/fetch-mock'

vi.stubGlobal('fetch', mockFetch)

function objectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (value instanceof FormData) {
    const parts: string[] = []
    value.forEach((entry, name) => {
      parts.push(name)
      if (typeof entry === 'string') parts.push(entry)
    })
    return parts
  }
  if (Array.isArray(value)) return value.flatMap(objectStrings)
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([name, nested]) => [
      name,
      ...objectStrings(nested),
    ])
  }
  return []
}

function requestPayload(): string {
  return mockFetch.mock.calls
    .flatMap(([url, options]) => {
      const parts = [String(url)]
      if (options && typeof options === 'object') {
        const init = options as RequestInit
        parts.push(...objectStrings(init.headers), ...objectStrings(init.body))
      }
      return parts
    })
    .join('\n')
}

async function makeKeyMaterial(): Promise<{ key: CryptoKey; rawKey: string }> {
  const key = await generateKey()
  return { key, rawKey: await exportKey(key) }
}

describe('the encryption key never reaches the backend', () => {
  beforeEach(() => {
    mockFetch.mockReset()
    mockFetch.mockResolvedValue(
      createFetchMock({ json: () => Promise.resolve({ id: 'evt-1', status: 'complete' }) })
    )
  })

  it('sends ciphertext, not the key, when creating, updating, and attaching a Story', async () => {
    const { key, rawKey } = await makeKeyMaterial()
    const encryptedTitle = await encrypt('Tytuł wspomnienia', key)
    const encryptedNarrative = await encrypt('Moja historia', key)

    await createEvent({ title: encryptedTitle })
    await updateEvent('evt-1', { title: encryptedTitle, place: 'Warszawa' })
    await attachNarrative('evt-1', {
      title: encryptedTitle,
      summary: encryptedNarrative,
      source_event_ids: [],
    })

    const payload = requestPayload()
    expect(payload).toContain(encryptedTitle)
    expect(payload).not.toContain('Tytuł wspomnienia')
    expect(payload).not.toContain(rawKey)
  })

  it('uploads audio and encrypted transcripts without the key', async () => {
    const { key, rawKey } = await makeKeyMaterial()
    const encryptedTranscript = await encrypt('Moje wspomnienia', key)

    await addRecording('evt-1', new Blob(['audio'], { type: 'audio/webm' }), 'initial_story', 60)
    await updateRecordingTranscript('rec-1', encryptedTranscript)
    await retryTranscribe('rec-1')

    const payload = requestPayload()
    expect(payload).toContain(encryptedTranscript)
    expect(payload).not.toContain(rawKey)
  })

  it('sends generation material without the key', async () => {
    const { rawKey } = await makeKeyMaterial()

    await completeEvent('evt-1', ['Moje wspomnienia'], [{ question: 'Gdzie?', answer: 'Warszawa' }])
    await generateMetaStory([
      { title: 'Źródło', summary: 'Opis', date: '2020-01-01', transcripts: ['Treść'] },
    ])

    expect(requestPayload()).not.toContain(rawKey)
  })
})
