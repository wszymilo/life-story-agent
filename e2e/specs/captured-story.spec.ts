import { expect, test, type Page } from '@playwright/test'
import { getCurrentIdToken, getStorytellerUid } from '../support/auth'
import { deleteStory, E2ESeedError } from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'
import { hideEmulatorWarning } from '../support/emulator-warning'
import { installFixtureRecorder } from '../support/media'
import { selectScenario } from '../support/scenario'
import { expectString, isRecord } from '../support/validation'

/**
 * Primary Storyteller journey, fully offline against committed fixtures:
 * record audio, see the Transcript, answer Follow-up Questions with TTS, run the
 * Generator-Reviewer completion, and land the Complete Story on the Timeline.
 *
 * The flow must follow the fixture call order exactly. Extra AI calls (Next
 * Question, extra TTS) desynchronise the proxy and trigger a 409.
 */
const SCENARIO = 'captured-grounded'
const GENERATED_TITLE = 'Chwile z Dzieciństwa w Górskiej Wiosce'

const MAIN_TRANSCRIPT =
  'Urodziłem się w małym miasteczku na południe Polski niedaleko gór.'
const Q1 =
  'Jak wyglądały twoje zabawy z dziećmi sąsiadów? Pamiętasz jakieś szczególne miejsca, w których się spotykaliście lub konkretne gry, które lubiliście?'
const Q2 =
  'Jakie były Twoje ulubione miejsca na podwórku lub w lesie, gdzie bawiliście się z dziećmi sąsiadów? Czy pamiętasz jakieś konkretne przygody, które tam przeżyliście?'
const Q3 =
  'Jakie konkretne wspomnienia związane z Frankiem, Waszym psem, powracają do Ciebie, kiedy myślisz o tych zabawach na podwórku? Czy było coś wyjątkowego w jego zachowaniu, co szczególnie zapadło Ci w pamięć?'
const NARRATIVE_SNIPPET = 'malowniczych gór'

let cleanupToken: string | null = null
let cleanupStoryId: string | null = null

test.afterAll(async () => {
  if (!cleanupToken || !cleanupStoryId) return
  try {
    await deleteStory(cleanupToken, cleanupStoryId)
  } catch (error) {
    // A failed run may leave the Story; anything other than 404 is a defect.
    if (!(error instanceof E2ESeedError) || error.status !== 404) {
      throw error
    }
  }
})

test('records a Captured Story, answers follow-ups, and completes it', async ({
  page,
}) => {
  // Polish is the product default; keep role names aligned with pl.json.
  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })
  await hideEmulatorWarning(page)

  // The browser must upload byte-identical fixture audio. Clips are consumed in
  // recording order: initial story, first answer, second answer.
  await installFixtureRecorder(page, {
    scenario: SCENARIO,
    clips: ['main', '001', '002'],
  })
  await selectScenario(SCENARIO)

  const uid = getStorytellerUid()
  const key = generateKnownKey()

  // Seed the known key before useEncryption mounts so decryption uses it.
  await page.goto('/login')
  await seedKeyInIndexedDB(page, uid, key)
  cleanupToken = await getCurrentIdToken(page)

  await page.goto('/record')

  const startButton = page.getByRole('button', {
    name: 'Rozpocznij nagrywanie',
  })
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stopButton = page.getByRole('button', {
    name: 'Zatrzymaj nagrywanie',
  })
  await expect(stopButton).toBeVisible()

  // The Story is created, the audio uploaded, and a Transcript returned. Wait
  // for both network outcomes to prove upload rather than trusting transient UI.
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
  cleanupStoryId = expectString(createdStoryBody.id, 'created Story id')

  expect((await uploadResponse).ok()).toBeTruthy()

  await expect(
    page.getByRole('heading', { name: 'Historia nagrana!' }),
  ).toBeVisible()
  await expect(page.getByText(MAIN_TRANSCRIPT)).toBeVisible()

  // Enter the interview: analyze the Transcript, then generate Q1.
  await page.getByRole('button', { name: 'Przejdź do wywiadu' }).click()
  await expect(page).toHaveURL(/\/interview\/[^/]+$/)

  await expect(page.getByText(Q1)).toBeVisible({ timeout: 30_000 })
  await playQuestionTts(page)

  // Answer Q1 (clip 001); the page reloads and generates Q2.
  await recordAnswer(page)
  await expect(page.getByText(Q2)).toBeVisible({ timeout: 45_000 })

  await playQuestionTts(page)

  // Answer Q2 (clip 002); the reload generates Q3, which we leave unanswered.
  await recordAnswer(page)
  await expect(page.getByText(Q3)).toBeVisible({ timeout: 45_000 })

  await page.getByRole('button', { name: 'Zakończ wywiad' }).click()
  await expect(
    page.getByRole('heading', { name: 'Wywiad zakończony!' }),
  ).toBeVisible()

  // Completion runs the generator, reviewer, Title, and Time Anchor calls.
  await page.getByRole('button', { name: 'Przejdź do osi czasu' }).click()
  await expect(page).toHaveURL(/\/summary\/[^/]+$/)

  const saveButton = page.getByRole('button', {
    name: 'Zapisz i przejdź do osi czasu',
  })
  await expect(saveButton).toBeVisible({ timeout: 30_000 })
  await expect(
    page.getByRole('heading', { level: 1, name: GENERATED_TITLE }),
  ).toBeVisible()
  await expect(page.getByText(NARRATIVE_SNIPPET)).toBeVisible()

  await saveButton.click()
  await expect(page).toHaveURL(/\/$/)
  await expect(
    page.getByRole('heading', { level: 3, name: GENERATED_TITLE }),
  ).toBeVisible()
})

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
