/**
 * API seeding helpers backed by the real FastAPI endpoints.
 *
 * No test-only routes: a Complete Source Story is created with `POST /api/events`
 * followed by `POST /api/events/{id}/narrative`, which encrypts Title and
 * Narrative client-side and marks the Story complete without calling AI.
 */
import { encryptWithKey } from './crypto'
import {
  expectNullableString,
  expectString,
  expectStringArray,
  isRecord,
} from './validation'

export const BACKEND_URL = (
  process.env.E2E_BACKEND_URL ?? 'http://localhost:8000'
).replace(/\/+$/, '')

export interface StoryRow {
  id: string
  user_id: string
  title: string | null
  summary: string | null
  status: string
  time_anchor: string | null
  time_anchor_date: string | null
  source_event_ids: string[]
}

export interface SeededStory extends StoryRow {
  /** Plaintext Title before encryption, including the generated unique suffix. */
  plaintextTitle: string
  /** Plaintext Narrative before encryption. */
  plaintextSummary: string
}

export interface SeedCompleteStoryOptions {
  token: string
  key: string
  title: string
  summary: string
  timeAnchor?: string
  timeAnchorDate?: string
  sourceEventIds?: string[]
}

export interface SeedDraftStoryOptions {
  token: string
  key: string
  title: string
  timeAnchor?: string
  timeAnchorDate?: string
}

export class E2ESeedError extends Error {
  readonly status: number
  readonly body: string

  constructor(message: string, status: number, body: string) {
    super(message)
    this.name = 'E2ESeedError'
    this.status = status
    this.body = body
  }
}

let titleSequence = 0

/** Build a Story Title that is distinct across calls, workers, and runs. */
export function uniqueStoryTitle(base: string): string {
  titleSequence += 1
  const suffix = [
    Date.now().toString(36),
    titleSequence.toString(36),
    Math.random().toString(36).slice(2, 8),
  ].join('-')
  return `${base} ${suffix}`
}

async function apiRequest(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(`${BACKEND_URL}${path}`, { ...init, headers })
  if (!response.ok) {
    const body = await response.text()
    throw new E2ESeedError(
      `${init.method ?? 'GET'} ${path} failed with ${response.status}: ${body}`,
      response.status,
      body,
    )
  }
  if (response.status === 204) {
    return undefined
  }
  return await response.json()
}

function parseStoryRow(value: unknown): StoryRow {
  if (!isRecord(value)) {
    throw new Error('Expected a Story object')
  }
  return {
    id: expectString(value.id, 'Story id'),
    user_id: expectString(value.user_id, 'Story user_id'),
    title: expectNullableString(value.title, 'Story title'),
    summary: expectNullableString(value.summary, 'Story summary'),
    status: expectString(value.status, 'Story status'),
    time_anchor: expectNullableString(value.time_anchor, 'Story time_anchor'),
    time_anchor_date: expectNullableString(
      value.time_anchor_date,
      'Story time_anchor_date',
    ),
    source_event_ids: expectStringArray(
      value.source_event_ids,
      'Story source_event_ids',
    ),
  }
}

function parseStoryRows(value: unknown): StoryRow[] {
  if (!Array.isArray(value)) {
    throw new Error('Expected an array of Stories')
  }
  return value.map(parseStoryRow)
}

/** Create a Draft Story whose Title is already ciphertext. */
export async function seedDraftStory(
  options: SeedDraftStoryOptions,
): Promise<SeededStory> {
  const { token, key, title, timeAnchor, timeAnchorDate } = options
  const plaintextTitle = uniqueStoryTitle(title)
  const encryptedTitle = await encryptWithKey(plaintextTitle, key)

  const story = parseStoryRow(
    await apiRequest(token, '/api/events', {
      method: 'POST',
      body: JSON.stringify({
        title: encryptedTitle,
        time_anchor: timeAnchor ?? null,
        time_anchor_date: timeAnchorDate ?? null,
      }),
    }),
  )

  return {
    ...story,
    plaintextTitle,
    plaintextSummary: '',
  }
}

/**
 * Seed a Complete Source Story without AI.
 *
 * Encrypts the Title and Narrative with the caller's known key, then attaches
 * them through the same endpoint the UI uses.
 */
export async function seedCompleteStory(
  options: SeedCompleteStoryOptions,
): Promise<SeededStory> {
  const {
    token,
    key,
    title,
    summary,
    timeAnchor,
    timeAnchorDate,
    sourceEventIds,
  } = options
  const plaintextTitle = uniqueStoryTitle(title)
  const encryptedTitle = await encryptWithKey(plaintextTitle, key)
  const encryptedSummary = await encryptWithKey(summary, key)

  const draft = parseStoryRow(
    await apiRequest(token, '/api/events', {
      method: 'POST',
      body: JSON.stringify({ title: encryptedTitle }),
    }),
  )

  const story = parseStoryRow(
    await apiRequest(token, `/api/events/${draft.id}/narrative`, {
      method: 'POST',
      body: JSON.stringify({
        title: encryptedTitle,
        summary: encryptedSummary,
        time_anchor: timeAnchor ?? null,
        time_anchor_date: timeAnchorDate ?? null,
        source_event_ids: sourceEventIds ?? [],
      }),
    }),
  )

  return {
    ...story,
    plaintextTitle,
    plaintextSummary: summary,
  }
}

/** Convenience wrapper for seeding a Story owned by a second Storyteller. */
export async function createSecondStorytellerStory(
  token: string,
  key: string,
  options: {
    title?: string
    summary?: string
    timeAnchor?: string
    timeAnchorDate?: string
  } = {},
): Promise<SeededStory> {
  return seedCompleteStory({
    token,
    key,
    title: options.title ?? 'E2E Second Storyteller Story',
    summary:
      options.summary ?? 'Syntetyczne wspomnienie drugiego narratora.',
    timeAnchor: options.timeAnchor,
    timeAnchorDate: options.timeAnchorDate,
  })
}

export async function listStories(token: string): Promise<StoryRow[]> {
  return parseStoryRows(await apiRequest(token, '/api/events'))
}

export async function getStory(
  token: string,
  id: string,
): Promise<StoryRow> {
  return parseStoryRow(await apiRequest(token, `/api/events/${id}`))
}

export async function deleteStory(token: string, id: string): Promise<void> {
  await apiRequest(token, `/api/events/${id}`, { method: 'DELETE' })
}
