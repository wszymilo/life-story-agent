import type { Page, Response } from '@playwright/test'
import { expect, test } from '../support/test'
import { getCurrentIdToken, getStorytellerUid } from '../support/auth'
import {
  deleteStory,
  E2ESeedError,
  getStory,
} from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'
import { hideEmulatorWarning } from '../support/emulator-warning'
import { installFixtureRecorder } from '../support/media'
import {
  playQuestionTts,
  POLISH_RECORDING,
  recordAnswer,
  recordInitialStory,
} from '../support/recording'
import { selectScenario } from '../support/scenario'
import { expectString, isRecord } from '../support/validation'

/**
 * Refusal and Own-Words journey, fully offline against the committed
 * `captured-refusal` fixtures.
 *
 * The fixture replays the interview phase of `captured-grounded` (initial
 * recording, two answers, two TTS questions), then runs the Generator-Reviewer
 * retry loop until the Narrative is ungrounded. `POST /api/events/{id}/complete`
 * answers `422 narrative_ungrounded`, so the Summary shows the refusal panel.
 * The call-15 speech fixture is unreachable: a refusal never renders Listen.
 *
 * Both outcomes are covered: Leave as Draft keeps the Story as a continuable
 * Draft with no persisted Narrative, and End with own words attaches an
 * Own-Words Narrative and completes the Story.
 */
const SCENARIO = 'captured-refusal'

const MAIN_TRANSCRIPT_SNIPPET =
  'Urodziłem się w małym miasteczku na południu Polski'
const Q1 =
  'Jakie konkretne wspomnienie z czasów, gdy bawiłeś się z dziećmi sąsiadów w ogrodzie, najbardziej utkwiło Ci w pamięci i jakie emocje temu towarzyszyły?'
const A1 =
  'Najczęściej bawiliśmy się w chowanego na podwórku oraz w lesie.'
const Q2 =
  'Jakie szczegółowe wspomnienia z zabawy w chowanego na podwórku i w lesie z dzieciństwa najbardziej zapadły Ci w pamięć, a może pamiętasz jakieś konkretne sytuacje, które wówczas miały miejsce?'
const Q3 =
  'Jak wyglądały te chwile spędzone z dziećmi sąsiadów w okolicach budy Franka? Czy pamiętasz jakieś konkretne zdarzenie, które szczególnie zapadło Ci w pamięć, a może związane z tym miejscem ukrycie miało dla Ciebie jakieś szczególne znaczenie?'

const LEAVE_TITLE = 'Wspomnienie o dzieciństwie'
const OWN_WORDS_TITLE = 'Opowieść o zabawach na podwórku'

test('leaving as Draft keeps the Story continuable and persists no Narrative', async ({
  page,
}) => {
  const { storyId, token } = await runToRefusal(page, LEAVE_TITLE)
  try {
    await page
      .getByRole('button', { name: 'Zostaw jako wersję roboczą' })
      .click()

    // Back on the Timeline, the Story is still a Draft.
    await expect(page).toHaveURL(/\/$/)
    await expect(
      page.getByRole('heading', { level: 3, name: LEAVE_TITLE }),
    ).toBeVisible()
    await expect(page.getByText('Wersja robocza')).toBeVisible()

    // The failed completion never attached a Narrative.
    const row = await getStory(token, storyId)
    expect(row.status).toBe('draft')
    expect(row.summary ?? '').toBe('')

    // The Draft is continuable: its detail offers Continue Interview.
    await page.getByRole('heading', { level: 3, name: LEAVE_TITLE }).click()
    await expect(page).toHaveURL(new RegExp(`/event/${storyId}$`))
    await expect(
      page.getByRole('button', { name: 'Kontynuuj wywiad' }),
    ).toBeVisible()
  } finally {
    await deleteStoryTolerant(token, storyId)
  }
})

test('ending with own words attaches an Own-Words Narrative and completes the Story', async ({
  page,
}) => {
  const { storyId, token } = await runToRefusal(page, OWN_WORDS_TITLE)
  try {
    await page
      .getByRole('button', { name: 'Zakończ moimi własnymi słowami' })
      .click()

    // The Summary now shows the Own-Words badge and the assembled Narrative:
    // the main Transcript, then answered questions as Polish P:/O: pairs.
    const badge = page.getByText('Własnymi słowami opowiadającej')
    await expect(badge).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(MAIN_TRANSCRIPT_SNIPPET)).toBeVisible()
    await expect(page.getByText(`P: ${Q1}`)).toBeVisible()
    await expect(page.getByText(`O: ${A1}`)).toBeVisible()
    await expect(page.getByText(`P: ${Q2}`)).toBeVisible()

    // The backend stores the Story as Complete with a Narrative.
    const row = await getStory(token, storyId)
    expect(row.status).toBe('complete')
    expect(row.summary ?? '').not.toBe('')

    // The client-side Own-Words marker records this Story.
    const ownWordsIds = await page.evaluate(() => {
      const raw = window.localStorage.getItem('ownWordsEventIds')
      if (!raw) return []
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === 'string')
        : []
    })
    expect(ownWordsIds).toContain(storyId)

    // The badge survives the journey to the persisted Story.
    await page
      .getByRole('button', { name: 'Zapisz i przejdź do osi czasu' })
      .click()
    await expect(page).toHaveURL(/\/$/)
    await page.getByRole('heading', { level: 3, name: OWN_WORDS_TITLE }).click()
    await expect(page).toHaveURL(new RegExp(`/event/${storyId}$`))
    await expect(
      page.getByRole('heading', { level: 1, name: OWN_WORDS_TITLE }),
    ).toBeVisible()
    await expect(page.getByText('Własnymi słowami opowiadającej')).toBeVisible()
  } finally {
    await deleteStoryTolerant(token, storyId)
  }
})

interface JourneyContext {
  storyId: string
  token: string
}

/**
 * Drive the full captured Story journey up to the refusal panel: record, answer
 * two follow-ups with TTS, then run the refused completion.
 */
async function runToRefusal(
  page: Page,
  title: string,
): Promise<JourneyContext> {
  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })
  await hideEmulatorWarning(page)

  // Byte-identical fixture audio, consumed in recording order.
  await installFixtureRecorder(page, {
    scenario: SCENARIO,
    clips: ['main', '001', '002'],
  })
  // Selecting resets the proxy cursor; do it before any AI call.
  await selectScenario(SCENARIO)

  const token = await signInAndSeedKey(page)

  await page.goto('/record')
  const storyId = await recordInitialStory(page, {
    copy: POLISH_RECORDING,
    title,
  })
  await expect(
    page.getByRole('heading', { name: 'Historia nagrana!' }),
  ).toBeVisible()
  await expect(page.getByText(MAIN_TRANSCRIPT_SNIPPET)).toBeVisible()

  await runInterview(page)
  await reachRefusal(page)

  return { storyId, token }
}

/** Sign in through the seeded auth state and seed the known encryption key. */
async function signInAndSeedKey(page: Page): Promise<string> {
  const uid = getStorytellerUid()
  const key = generateKnownKey()

  await page.goto('/login')
  await seedKeyInIndexedDB(page, uid, key)
  return getCurrentIdToken(page)
}

/** Enter the interview, answer Q1/Q2 with TTS, and leave Q3 unanswered. */
async function runInterview(page: Page) {
  await page.getByRole('button', { name: 'Przejdź do wywiadu' }).click()
  await expect(page).toHaveURL(/\/interview\/[^/]+$/)

  await expect(page.getByText(Q1)).toBeVisible({ timeout: 30_000 })
  await playQuestionTts(page, POLISH_RECORDING)

  await recordAnswer(page, POLISH_RECORDING)
  await expect(page.getByText(Q2)).toBeVisible({ timeout: 45_000 })
  await playQuestionTts(page, POLISH_RECORDING)

  // Q3 is generated but left unanswered, mirroring the fixture call order.
  await recordAnswer(page, POLISH_RECORDING)
  await expect(page.getByText(Q3)).toBeVisible({ timeout: 45_000 })

  await page.getByRole('button', { name: 'Zakończ wywiad' }).click()
  await expect(
    page.getByRole('heading', { name: 'Wywiad zakończony!' }),
  ).toBeVisible()
}

/** Open the Summary, assert the 422 contract, and wait for the refusal panel. */
async function reachRefusal(page: Page) {
  // Completion runs the generator and rejected reviewer retries, then refuses.
  const completionResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      /^\/api\/events\/[^/]+\/complete$/.test(
        new URL(response.url()).pathname,
      ),
  )
  await page.getByRole('button', { name: 'Przejdź do osi czasu' }).click()
  await expect(page).toHaveURL(/\/summary\/[^/]+$/)
  await expectUngroundedRefusal(await completionResponse)

  const refusal = page.getByRole('alert')
  await expect(
    refusal.getByRole('heading', {
      level: 1,
      name: 'Nie udało się bezpiecznie opowiedzieć tej historii',
    }),
  ).toBeVisible({ timeout: 45_000 })
}

/**
 * Assert the backend refusal contract: HTTP 422 with metadata only, no prose.
 */
async function expectUngroundedRefusal(response: Response): Promise<void> {
  expect(response.status()).toBe(422)
  const body: unknown = await response.json()
  if (!isRecord(body) || !isRecord(body.detail)) {
    throw new Error('complete endpoint did not return a detail object')
  }
  const detail = body.detail
  expect(detail.code).toBe('narrative_ungrounded')
  expect(typeof detail.attempts).toBe('number')
  expect(typeof detail.retries).toBe('number')
  expect(expectString(detail.reason, 'refusal reason').length).toBeGreaterThan(0)
  expect(
    expectString(detail.suggested_title, 'refusal suggested_title').length,
  ).toBeGreaterThan(0)
  expect(
    detail.suggested_time_anchor === null ||
      typeof detail.suggested_time_anchor === 'string',
  ).toBe(true)
  if (!isRecord(detail.material)) {
    throw new Error('refusal detail is missing its material counts')
  }
  expect(typeof detail.material.transcripts).toBe('number')
  expect(typeof detail.material.answers).toBe('number')
}

/** Delete a Story, treating an already-absent 404 as success. */
async function deleteStoryTolerant(token: string, storyId: string) {
  try {
    await deleteStory(token, storyId)
  } catch (error) {
    if (!(error instanceof E2ESeedError) || error.status !== 404) {
      throw error
    }
  }
}
