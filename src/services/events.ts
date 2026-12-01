import { fetchApi, fetchJson } from './api'

export interface NarrativeUngroundedDetail {
  code: 'narrative_ungrounded'
  attempts: number
  retries: number
  material:
    | { transcripts: number; answers: number }
    | { sources: number }
  reason: string
  suggested_title: string
  suggested_time_anchor: string | null
}

/** Refusal returned when a generated Narrative cannot be grounded. */
export class NarrativeUngroundedError extends Error {
  readonly detail: NarrativeUngroundedDetail

  constructor(detail: NarrativeUngroundedDetail) {
    super('Narrative ungrounded')
    this.name = 'NarrativeUngroundedError'
    this.detail = detail
  }
}

function getDetail(body: unknown): unknown {
  if (typeof body === 'object' && body !== null && 'detail' in body) {
    return (body as { detail: unknown }).detail
  }
  return undefined
}

function isNarrativeUngroundedDetail(
  value: unknown
): value is NarrativeUngroundedDetail {
  if (typeof value !== 'object' || value === null) return false
  const detail = value as Record<string, unknown>
  const material = detail.material
  if (typeof material !== 'object' || material === null) return false
  const counts = material as Record<string, unknown>
  const hasCapturedMaterial =
    typeof counts.transcripts === 'number' && typeof counts.answers === 'number'
  const hasSourceMaterial = typeof counts.sources === 'number'
  return (
    detail.code === 'narrative_ungrounded' &&
    typeof detail.attempts === 'number' &&
    typeof detail.retries === 'number' &&
    typeof detail.reason === 'string' &&
    typeof detail.suggested_title === 'string' &&
    (detail.suggested_time_anchor === null ||
      typeof detail.suggested_time_anchor === 'string') &&
    (hasCapturedMaterial || hasSourceMaterial)
  )
}

async function throwIfNarrativeUngrounded(response: Response): Promise<void> {
  if (response.ok) return
  const body: unknown = await response.json().catch(() => ({}))
  const detail = getDetail(body)
  if (isNarrativeUngroundedDetail(detail)) {
    throw new NarrativeUngroundedError(detail)
  }
  throw new Error(getDetailMessage(detail, response.status))
}

function getDetailMessage(detail: unknown, status: number): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((entry) => {
        if (typeof entry === 'string') return entry
        if (typeof entry === 'object' && entry !== null && 'msg' in entry) {
          const msg = (entry as { msg?: unknown }).msg
          return typeof msg === 'string' ? msg : String(entry)
        }
        return String(entry)
      })
      .join('; ')
  }
  return `Request failed: ${status}`
}

export interface RecordingError extends Error {
  audioUrl?: string
  recordingId?: string
}

export interface CreateEventInput {
  title: string
  time_anchor?: string
  time_anchor_date?: string
  place?: string
}

export interface UpdateEventInput {
  title?: string
  time_anchor?: string
  time_anchor_date?: string
  place?: string
}

export interface AttachNarrativeInput {
  title: string
  summary: string
  time_anchor?: string | null
  time_anchor_date?: string | null
  source_event_ids?: string[]
}

export interface EventData {
  id: string
  user_id: string
  title: string | null
  time_anchor: string | null
  time_anchor_date: string | null
  place: string | null
  status: string
  summary: string | null
  created_at: string
  updated_at: string
  source_event_ids?: string[] | null
  recordings?: AudioRecording[]
}

export interface AudioRecording {
  id: string
  event_id: string
  sequence_order: number
  audio_url: string | null
  transcript: string | null
  recording_type: string
  duration_seconds: number | null
  created_at: string
  detail?: string
}

export interface RetryTranscriptionResponse {
  recording_id: string
  event_id: string
  transcript: string
}

export async function createEvent(data: CreateEventInput): Promise<EventData> {
  return fetchJson<EventData>('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function getEvent(eventId: string): Promise<EventData> {
  return fetchJson<EventData>(`/api/events/${eventId}`)
}

export async function updateEvent(eventId: string, data: UpdateEventInput): Promise<EventData> {
  return fetchJson<EventData>(`/api/events/${eventId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function attachNarrative(
  eventId: string,
  data: AttachNarrativeInput
): Promise<EventData> {
  return fetchJson<EventData>(`/api/events/${eventId}/narrative`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
}

export async function streamAudio(eventId: string, recordingId: string): Promise<Blob> {
  const response = await fetchApi(`/api/events/${eventId}/recordings/${recordingId}/audio`)
  if (!response.ok) {
    throw new Error('Failed to load audio')
  }
  return response.blob()
}

export async function listEvents(): Promise<EventData[]> {
  return fetchJson<EventData[]>('/api/events')
}

export async function deleteEvent(eventId: string): Promise<void> {
  const response = await fetchApi(`/api/events/${eventId}`, { method: 'DELETE' })
  if (!response.ok) {
    throw new Error('Failed to delete event')
  }
}

export async function addRecording(
  eventId: string,
  audioBlob: Blob,
  recordingType: string = 'initial_story',
  durationSeconds?: number
): Promise<AudioRecording> {
  const formData = new FormData()
  formData.append('file', audioBlob, 'recording.webm')
  formData.append('recording_type', recordingType)
  if (durationSeconds !== undefined) {
    formData.append('duration_seconds', String(durationSeconds))
  }

  const response = await fetchApi(`/api/events/${eventId}/recordings`, {
    method: 'POST',
    body: formData,
  })

  const result = await response.json()
  if (!response.ok) {
    const error = new Error(result.detail || 'Failed to add recording')
    ;(error as RecordingError).audioUrl = result.audio_url
    ;(error as RecordingError).recordingId = result.id
    throw error
  }
  return result
}

export async function updateRecordingTranscript(
  recordingId: string,
  transcript: string
): Promise<AudioRecording> {
  return fetchJson<AudioRecording>(`/api/events/recordings/${recordingId}/transcript`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript }),
  })
}

export async function retryTranscribe(recordingId: string): Promise<RetryTranscriptionResponse> {
  return fetchJson<RetryTranscriptionResponse>(
    `/api/events/recordings/${recordingId}/transcribe`,
    { method: 'POST' }
  )
}

export interface CompletedEvent {
  id: string
  title: string
  summary: string
  status: string
  time_anchor_date: string | null
}

export interface QuestionAnswer {
  question: string
  answer: string
}

export async function completeEvent(
  eventId: string,
  transcripts: string[],
  questionsAndAnswers: QuestionAnswer[]
): Promise<CompletedEvent> {
  const response = await fetchApi(`/api/events/${eventId}/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcripts, questions_and_answers: questionsAndAnswers }),
  })
  await throwIfNarrativeUngrounded(response)
  return response.json()
}

export interface MetaStorySource {
  title: string
  summary: string
  date: string
  transcripts: string[]
}

export interface MetaStoryResult {
  title: string
  summary: string
  _eval_scores?: {
    factual_accuracy: number
    coherence: number
    completeness: number
    overall_score: number
  }
}

export async function generateMetaStory(sources: MetaStorySource[]): Promise<MetaStoryResult> {
  const response = await fetchApi('/api/events/meta-generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sources }),
  })
  await throwIfNarrativeUngrounded(response)
  return response.json()
}
