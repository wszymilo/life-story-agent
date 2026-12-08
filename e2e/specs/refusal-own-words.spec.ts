import { expect, test, type Page } from '@playwright/test'
import { getCurrentIdToken, getStorytellerUid } from '../support/auth'
import {
  deleteStory,
  E2ESeedError,
  getStory,
} from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'
import { installFixtureRecorder } from '../support/media'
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

let cleanupToken: string | null = null
const cleanupStoryIds: string[] = []

test.afterAll(async () => {
  if (!cleanupToken) return
  for (const id of cleanupStoryIds) {
    try {
      await deleteStory(cleanupToken, id)
    } catch (error) {
      // A failed run may leave the Story; anything other than 404 is a defect.
      if (!(error instanceof E2ESeedError) || error.status !== 404) {
        throw error
      }
    }
  }
})

test('leaving as Draft keeps the Story continuable and persists no Narrative', async ({
  page,
}) => {
  const { storyId, token } = await runToRefusal(page, LEAVE_TITLE)

  await page.getByRole('button', { name: 'Zostaw jako wersję roboczą' }).click()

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
})

test('ending with own words attaches an Own-Words Narrative and completes the Story', async ({
  page,
}) => {
  const { storyId, token } = await runToRefusal(page, OWN_WORDS_TITLE)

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
  await page.getByRole('button', { name: 'Zapisz i przejdź do osi czasu' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole('heading', { level: 3, name: OWN_WORDS_TITLE }).click()
  await expect(page).toHaveURL(new RegExp(`/event/${storyId}$`))
  await expect(
    page.getByRole('heading', { level: 1, name: OWN_WORDS_TITLE }),
  ).toBeVisible()
  await expect(page.getByText('Własnymi słowami opowiadającej')).toBeVisible()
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

  // Byte-identical fixture audio, consumed in recording order.
  await installFixtureRecorder(page, {
    scenario: SCENARIO,
    clips: ['main', '001', '002'],
  })
  // Selecting resets the proxy cursor; do it before any AI call.
  await selectScenario(SCENARIO)

  const token = await signInAndSeedKey(page)

  await page.goto('/record')
  const storyId = await recordInitialStory(page, title)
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
  const token = await getCurrentIdToken(page)
  cleanupToken = token
  return token
}

/** Record the initial story from the `main` clip and return the created Story id. */
async function recordInitialStory(page: Page, title: string): Promise<string> {
  await page.getByLabel('Tytuł (opcjonalnie)').fill(title)

  const startButton = page.getByRole('button', {
    name: 'Rozpocznij nagrywanie',
  })
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stopButton = page.getByRole('button', {
    name: 'Zatrzymaj nagrywanie',
  })
  await expect(stopButton).toBeVisible()

  const createStoryResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/events',
  )
  const uploadResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      /^\/api\/events\/[^/]+\/recordings$/.test(
        new URL(response.url()).pathname,
      ),
  )

  await stopButton.click()

  const createdStory = await createStoryResponse
  expect(createdStory.ok()).toBeTruthy()
  const createdStoryBody: unknown = await createdStory.json()
  if (!isRecord(createdStoryBody)) {
    throw new Error('POST /api/events returned a non-object payload')
  }
  const storyId = expectString(createdStoryBody.id, 'created Story id')
  cleanupStoryIds.push(storyId)

  expect((await uploadResponse).ok()).toBeTruthy()

  await expect(
    page.getByRole('heading', { name: 'Historia nagrana!' }),
  ).toBeVisible()
  await expect(page.getByText(MAIN_TRANSCRIPT_SNIPPET)).toBeVisible()
  return storyId
}

/** Enter the interview, answer Q1/Q2 with TTS, and leave Q3 unanswered. */
async function runInterview(page: Page) {
  await page.getByRole('button', { name: 'Przejdź do wywiadu' }).click()
  await expect(page).toHaveURL(/\/interview\/[^/]+$/)

  await expect(page.getByText(Q1)).toBeVisible({ timeout: 30_000 })
  await playQuestionTts(page)

  await recordAnswer(page)
  await expect(page.getByText(Q2)).toBeVisible({ timeout: 45_000 })
  await playQuestionTts(page)

  // Q3 is generated but left unanswered, mirroring the fixture call order.
  await recordAnswer(page)
  await expect(page.getByText(Q3)).toBeVisible({ timeout: 45_000 })

  await page.getByRole('button', { name: 'Zakończ wywiad' }).click()
  await expect(
    page.getByRole('heading', { name: 'Wywiad zakończony!' }),
  ).toBeVisible()
}

/** Open the Summary and wait for the refused completion to show the panel. */
async function reachRefusal(page: Page) {
  // Completion runs the generator and rejected reviewer retries, then refuses.
  await page.getByRole('button', { name: 'Przejdź do osi czasu' }).click()
  await expect(page).toHaveURL(/\/summary\/[^/]+$/)

  const refusal = page.getByRole('alert')
  await expect(
    refusal.getByRole('heading', {
      level: 1,
      name: 'Nie udało się bezpiecznie opowiedzieć tej historii',
    }),
  ).toBeVisible({ timeout: 45_000 })
}

/** Start and stop a recording so the answer uploads; the caller awaits reload. */
async function recordAnswer(page: Page) {
  const startButton = page.getByRole('button', {
    name: 'Rozpocznij nagrywanie',
  })
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stopButton = page.getByRole('button', {
    name: 'Zatrzymaj nagrywanie',
  })
  await expect(stopButton).toBeVisible()
  await stopButton.click()
}

/** Play the current question with TTS and wait for playback to finish. */
async function playQuestionTts(page: Page) {
  await page.getByRole('button', { name: 'Odtwórz pytanie' }).click()
  await expect(
    page.getByRole('button', { name: 'Odtwarzamy...' }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Odtwórz pytanie' }),
  ).toBeVisible({ timeout: 30_000 })
}
