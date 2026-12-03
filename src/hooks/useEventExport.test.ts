import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import JSZip from 'jszip'
import { useEventExport } from './useEventExport'
import type { AudioRecording, EventData } from '../services/events'
import { mockFetch } from '../test/fetch-mock'

vi.stubGlobal('fetch', mockFetch)

function makeRecording(overrides: Partial<AudioRecording> = {}): AudioRecording {
  return {
    id: 'rec-1',
    event_id: 'evt-1',
    sequence_order: 1,
    audio_url: null,
    transcript: 'Moje wspomnienia z dziecinstwa',
    recording_type: 'initial_story',
    duration_seconds: 60,
    created_at: '2024-01-01T10:00:00Z',
    ...overrides,
  }
}

function makeEvent(overrides: Partial<EventData> = {}): EventData {
  return {
    id: 'evt-1',
    user_id: 'storyteller-1',
    title: 'Moja historia',
    time_anchor: null,
    time_anchor_date: '1945-04-01',
    place: null,
    status: 'complete',
    summary: 'Moje zycie w Warszawie',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    recordings: [makeRecording()],
    ...overrides,
  }
}

describe('useEventExport', () => {
  const createObjectURL = vi.fn((_blob?: Blob) => 'blob:export')
  const revokeObjectURL = vi.fn((_url?: string) => undefined)

  beforeEach(() => {
    mockFetch.mockReset()
    createObjectURL.mockClear()
    revokeObjectURL.mockClear()
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURL,
      configurable: true,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURL,
      configurable: true,
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('builds the archive in the browser without calling the backend', async () => {
    const { result } = renderHook(() => useEventExport())

    await act(async () => {
      await result.current.downloadExport(makeEvent())
    })

    expect(mockFetch).not.toHaveBeenCalled()
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)

    const blob = createObjectURL.mock.calls[0][0] as unknown as Blob
    const zip = await JSZip.loadAsync(blob)
    const files = Object.keys(zip.files)

    expect(files).toContain('Moja_historia.md')
    expect(files).toContain('artifacts/Moja_historia.txt')
    expect(await zip.file('artifacts/Moja_historia.txt')?.async('string')).toBe(
      'Moje wspomnienia z dziecinstwa'
    )
    expect(await zip.file('Moja_historia.md')?.async('string')).toContain(
      'Moje zycie w Warszawie'
    )
  })

  it('reports an export error when an audio file fails to load', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined)
    mockFetch.mockRejectedValueOnce(new Error('audio unavailable'))
    const event = makeEvent({
      recordings: [makeRecording({ audio_url: 'https://example.com/audio.webm' })],
    })

    const { result } = renderHook(() => useEventExport())

    await act(async () => {
      await result.current.downloadExport(event)
    })

    expect(result.current.exportError).toBe('audio unavailable')
    expect(alertSpy).toHaveBeenCalledWith('audio unavailable')
    expect(createObjectURL).not.toHaveBeenCalled()
  })
})
