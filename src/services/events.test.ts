import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  createEvent,
  getEvent,
  updateEvent,
  attachNarrative,
  listEvents,
  deleteEvent,
  addRecording,
  retryTranscribe,
  completeEvent,
  generateMetaStory,
  NarrativeUngroundedError,
  AudioRecording,
} from './events'
import { createFetchMock, createErrorResponse, mockFetch } from '../test/fetch-mock'

vi.stubGlobal('fetch', mockFetch)

describe('events service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockClear()
  })

  describe('createEvent', () => {
    it('creates event successfully', async () => {
      const mockEvent = { id: 'evt-1', title: 'My Story', status: 'recording' }
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(mockEvent) }))

      const result = await createEvent({ title: 'My Story' })

      expect(result).toEqual(mockEvent)
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/events',
        expect.objectContaining({ method: 'POST' })
      )
    })

    it('throws on network error', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      await expect(createEvent({ title: 'Test' })).rejects.toThrow()
    })
  })

  describe('getEvent', () => {
    it('fetches event by id', async () => {
      const mockEvent = { id: 'evt-1', title: 'Test' }
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(mockEvent) }))

      const result = await getEvent('evt-1')

      expect(result).toEqual(mockEvent)
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/events/evt-1',
        expect.any(Object)
      )
    })

    it('throws when not found', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Not found', 404))

      await expect(getEvent('evt-1')).rejects.toThrow('Not found')
    })
  })

  describe('updateEvent', () => {
    it('updates event successfully', async () => {
      const mockEvent = { id: 'evt-1', title: 'Updated' }
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(mockEvent) }))

      const result = await updateEvent('evt-1', { title: 'Updated' })

      expect(result).toEqual(mockEvent)
    })

    it('throws on validation error', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Invalid', 422))

      await expect(updateEvent('evt-1', { title: '' })).rejects.toThrow('Invalid')
    })

    it('sends only editable fields, never narrative, status, or provenance', async () => {
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve({ id: 'evt-1' }) }))

      await updateEvent('evt-1', {
        title: 'Updated',
        time_anchor: 'Spring 1945',
        time_anchor_date: '1945-04-01',
        place: 'Warsaw',
      })

      const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body))
      expect(body).toEqual({
        title: 'Updated',
        time_anchor: 'Spring 1945',
        time_anchor_date: '1945-04-01',
        place: 'Warsaw',
      })
      expect(body).not.toHaveProperty('summary')
      expect(body).not.toHaveProperty('status')
      expect(body).not.toHaveProperty('source_event_ids')
    })
  })

  describe('attachNarrative', () => {
    it('posts the encrypted narrative to the attach endpoint', async () => {
      const mockEvent = { id: 'evt-1', title: 'enc-title', summary: 'enc-narrative', status: 'complete' }
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(mockEvent) }))

      const result = await attachNarrative('evt-1', {
        title: 'enc-title',
        summary: 'enc-narrative',
        time_anchor_date: '1945-04-01',
        source_event_ids: ['evt-a'],
      })

      expect(result).toEqual(mockEvent)
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/events/evt-1/narrative',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            title: 'enc-title',
            summary: 'enc-narrative',
            time_anchor_date: '1945-04-01',
            source_event_ids: ['evt-a'],
          }),
        })
      )
    })

    it('throws on conflict', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Already attached', 409))

      await expect(
        attachNarrative('evt-1', { title: 't', summary: 's' })
      ).rejects.toThrow('Already attached')
    })
  })

  describe('listEvents', () => {
    it('lists events successfully', async () => {
      const mockEvents = [{ id: 'evt-1' }, { id: 'evt-2' }]
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(mockEvents) }))

      const result = await listEvents()

      expect(result).toEqual(mockEvents)
    })

    it('throws on error', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Server error', 500))

      await expect(listEvents()).rejects.toThrow('Server error')
    })
  })

  describe('deleteEvent', () => {
    it('deletes event successfully', async () => {
      mockFetch.mockResolvedValueOnce(createFetchMock({ status: 204 }))

      await deleteEvent('evt-1')

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/events/evt-1',
        expect.objectContaining({ method: 'DELETE' })
      )
    })

    it('throws on error', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Not found', 404))

      await expect(deleteEvent('evt-1')).rejects.toThrow('Failed to delete event')
    })
  })

  describe('addRecording', () => {
    it('adds recording successfully', async () => {
      const mockRecording: AudioRecording = {
        id: 'rec-1',
        event_id: 'evt-1',
        sequence_order: 1,
        audio_url: 'https://example.com/audio.webm',
        transcript: 'My story text',
        recording_type: 'initial_story',
        duration_seconds: 60,
        created_at: new Date().toISOString(),
      }
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(mockRecording) }))

      const audioBlob = new Blob(['audio'], { type: 'audio/webm' })
      const result = await addRecording('evt-1', audioBlob, 'initial_story', 60)

      expect(result).toEqual(mockRecording)
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/events/evt-1/recordings',
        expect.objectContaining({ method: 'POST' })
      )
    })

    it('throws with audioUrl when transcription fails but audio saved', async () => {
      const errorResponse = {
        ok: false,
        status: 422,
        statusText: 'Unprocessable Entity',
        json: () =>
          Promise.resolve({
            detail: 'Transcription failed but audio saved',
            audio_url: 'https://example.com/audio.webm',
            id: 'rec-1',
          }),
      }
      mockFetch.mockResolvedValueOnce(errorResponse as unknown as Response)

      const audioBlob = new Blob(['audio'], { type: 'audio/webm' })
      await expect(addRecording('evt-1', audioBlob)).rejects.toThrow('Transcription failed but audio saved')
    })
  })

  describe('retryTranscribe', () => {
    it('returns the plaintext transcript response', async () => {
      const mockResponse = {
        recording_id: 'rec-1',
        event_id: 'evt-1',
        transcript: 'Transcribed text',
      }
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(mockResponse) }))

      const result = await retryTranscribe('rec-1')

      expect(result).toEqual(mockResponse)
      expect(result.transcript).toBe('Transcribed text')
    })

    it('throws on failure', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Transcription failed', 500))

      await expect(retryTranscribe('rec-1')).rejects.toThrow()
    })
  })

  describe('completeEvent', () => {
    it('completes event successfully', async () => {
      const completedEvent = { id: 'evt-1', title: 'My Story', summary: 'Summary text', status: 'completed' }
      mockFetch.mockResolvedValueOnce(createFetchMock({ json: () => Promise.resolve(completedEvent) }))

      const result = await completeEvent('evt-1', [], [])

      expect(result).toEqual(completedEvent)
      expect(result.status).toBe('completed')
    })

    it('throws on error', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Not found', 404))

      await expect(completeEvent('evt-1', [], [])).rejects.toThrow()
    })

    it('parses the structured narrative_ungrounded refusal', async () => {
      const detail = {
        code: 'narrative_ungrounded',
        attempts: 3,
        retries: 2,
        material: { transcripts: 1, answers: 2 },
        reason: 'grounding_failed',
        suggested_title: 'Childhood near Krakow',
        suggested_time_anchor: '1948-01-01',
      }
      mockFetch.mockResolvedValueOnce(
        createFetchMock({
          ok: false,
          status: 422,
          statusText: 'Unprocessable Entity',
          json: () => Promise.resolve({ detail }),
        })
      )

      let caught: unknown
      try {
        await completeEvent('evt-1', ['text'], [])
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(NarrativeUngroundedError)
      expect((caught as NarrativeUngroundedError).detail).toEqual(detail)
    })

    it('keeps a plain string 422 message', async () => {
      mockFetch.mockResolvedValueOnce(createErrorResponse('Bad material', 422))

      await expect(completeEvent('evt-1', [], [])).rejects.toThrow('Bad material')
    })
  })

  describe('generateMetaStory', () => {
    const sources = [
      { title: 'Alpha', summary: 'First', date: '1948', transcripts: [] },
      { title: 'Beta', summary: 'Second', date: '1965', transcripts: [] },
    ]

    it('posts the sources to the meta-generate endpoint', async () => {
      const result = { title: 'Combined', summary: 'A combined story.' }
      mockFetch.mockResolvedValueOnce(
        createFetchMock({ json: () => Promise.resolve(result) })
      )

      const returned = await generateMetaStory(sources)

      expect(returned).toEqual(result)
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/events/meta-generate',
        expect.objectContaining({ method: 'POST' })
      )
    })

    it('parses the structured meta narrative_ungrounded refusal', async () => {
      const detail = {
        code: 'narrative_ungrounded',
        attempts: 3,
        retries: 2,
        material: { sources: 2 },
        reason: 'grounding_failed',
        suggested_title: 'Alpha and Beta',
        suggested_time_anchor: '1948-01-01',
      }
      mockFetch.mockResolvedValueOnce(
        createFetchMock({
          ok: false,
          status: 422,
          statusText: 'Unprocessable Entity',
          json: () => Promise.resolve({ detail }),
        })
      )

      let caught: unknown
      try {
        await generateMetaStory(sources)
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(NarrativeUngroundedError)
      expect((caught as NarrativeUngroundedError).detail).toEqual(detail)
      expect((caught as NarrativeUngroundedError).detail.material).toEqual({
        sources: 2,
      })
    })
  })
})