/**
 * Stub the AI completion boundary for screen-level E2E checks.
 *
 * A Summary screen normally calls `POST /api/events/{id}/complete`, which calls
 * OpenAI. To exercise the real screen without a live key we seed a Draft Story
 * through the API, then fulfil only that one response with a deterministic,
 * synthetic, Polish-first grounded Narrative. The Summary screen still encrypts
 * the Narrative and calls the real `POST /api/events/{id}/narrative`, so the
 * client-side encryption and persistence path stays real.
 *
 * AI quality is out of scope: this is a synthetic response, not a fixture of
 * model behaviour. The real captured-story journey through the UI is ticket
 * #130. This helper is also reused by the security journey (#137).
 */
import type { Page } from '@playwright/test'
import { seedDraftStory, type SeededStory } from './api'
import { seedKeyInIndexedDB } from './crypto'

export const SYNTHETIC_GROUNDED_SUMMARY =
  'Wczesną wiosną 1948 roku pomagałam mamie w ogrodzie przy domu rodzinnym. ' +
  'Pamiętam zapach wilgotnej ziemi i to, jak uczyła mnie siać marchew. ' +
  'Śpiewałyśmy razem cicho, żeby nie obudzić młodszego brata.'

export interface SyntheticCompletion {
  id: string
  title: string
  summary: string
  status: string
  time_anchor_date: string | null
}

export interface OpenStubbedSummaryOptions {
  token: string
  key: string
  uid: string
  title: string
  timeAnchorDate?: string
  summary?: string
}

export interface StubbedSummary {
  story: SeededStory
  completion: SyntheticCompletion
}

const COMPLETE_ROUTE = /\/api\/events\/[^/]+\/complete(?:\?.*)?$/

/** Fulfil only the backend completion call with a synthetic grounded result. */
export async function stubCompletion(
  page: Page,
  completion: SyntheticCompletion,
): Promise<void> {
  await page.route(COMPLETE_ROUTE, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(completion),
    })
  })
}

/**
 * Seed the key and a Draft Story, stub completion, and open its Summary.
 *
 * Order matters: navigate to `/login` first (public, no redirect for an
 * authenticated user), seed the known key into IndexedDB for the Storyteller
 * uid, seed the Draft through the API, then open `/summary/<id>`.
 */
export async function openStubbedSummary(
  page: Page,
  options: OpenStubbedSummaryOptions,
): Promise<StubbedSummary> {
  await page.goto('/login')
  await seedKeyInIndexedDB(page, options.uid, options.key)

  const story = await seedDraftStory({
    token: options.token,
    key: options.key,
    title: options.title,
    timeAnchorDate: options.timeAnchorDate,
  })

  const completion: SyntheticCompletion = {
    id: story.id,
    title: story.plaintextTitle,
    summary: options.summary ?? SYNTHETIC_GROUNDED_SUMMARY,
    status: 'complete',
    time_anchor_date: options.timeAnchorDate ?? null,
  }
  await stubCompletion(page, completion)
  await page.goto(`/summary/${story.id}`)

  return { story, completion }
}
