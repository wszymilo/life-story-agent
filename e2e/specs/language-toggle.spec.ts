import { expect, test, type Page } from '@playwright/test'
import {
  getCurrentIdToken,
  getPersistedIdToken,
  getStorytellerUid,
} from '../support/auth'
import {
  deleteStory,
  E2ESeedError,
  updatePreferredLanguage,
} from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'
import { installFixtureRecorder } from '../support/media'
import { selectScenario } from '../support/scenario'
import { expectString, isRecord } from '../support/validation'

/**
 * Language toggle journey.
 *
 * Proves Polish is the product default, the Timeline toggle switches to English,
 * the choice survives a reload (via the backend `preferred_language`), and the
 * full Captured Story journey works in English against the committed
 * `english-toggle` fixture. The fixture has the same 14-call shape as
 * `captured-grounded`, so the flow must follow its call order exactly; extra AI
 * calls (Next Question, extra TTS) desynchronise the proxy and trigger a 409.
 */
const SCENARIO = 'english-toggle'
const GENERATED_TITLE = 'Childhood Adventures in Southern Poland'

const MAIN_TRANSCRIPT_SNIPPET =
  'I was born in a small town in southern Poland'
const Q1 =
  "What was your favorite outdoor game to play with the neighbor's children in that large yard, and can you describe one specific summer day when it felt especially joyful?"
const Q2 =
  'Can you describe a specific moment from playing hide-and-seek in the forest that stands out in your memory, perhaps involving a particular spot you loved to hide or a funny incident with your friends?'
const Q3 =
  'What was one of your most memorable experiences playing with Franek near the doghouse, and how did that bond with your dog shape your childhood adventures?'
const NARRATIVE_SNIPPET = 'Born in a small town in southern Poland'

let cleanupToken: string | null = null
let cleanupStoryId: string | null = null

test.afterAll(async () => {
  const token = cleanupToken ?? getPersistedIdToken()
  // Restore Polish so later specs and reruns see the product default.
  if (token) {
    await updatePreferredLanguage(token, 'pl')
  }
  if (!token || !cleanupStoryId) return
  try {
    await deleteStory(token, cleanupStoryId)
  } catch (error) {
    // A failed run may leave the Story; anything other than 404 is a defect.
    if (!(error instanceof E2ESeedError) || error.status !== 404) {
      throw error
    }
  }
})

test('defaults to Polish, switches to English, persists, and completes a Story', async ({
  page,
}) => {
  // The browser must upload byte-identical fixture audio. Clips are consumed in
  // recording order: initial story, first answer, second answer.
  await installFixtureRecorder(page, {
    scenario: SCENARIO,
    clips: ['main', '001', '002'],
  })

  const uid = getStorytellerUid()
  const key = generateKnownKey()

  // Seed the known key before useEncryption mounts so decryption uses it.
  await page.goto('/login')
  await seedKeyInIndexedDB(page, uid, key)
  cleanupToken = await getCurrentIdToken(page)

  // Polish is the default: the setup storage state seeds `i18nextLng='pl'` and
  // the onboarded profile's `preferred_language` is `pl`. Do not override it.
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Wyloguj' })).toBeVisible()
  await expect(page.getByTitle('Język')).toBeVisible()
  await expect(
    page.getByText('Jeszcze nie masz wspomnień. Zacznij je nagrywać!'),
  ).toBeVisible()

  // Switch to English through the real Timeline toggle, which also persists the
  // choice to the backend (`PUT /api/users/me/language`).
  const languageUpdate = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/users/me/language',
  )
  await page.getByTitle('Język').click()
  expect((await languageUpdate).ok()).toBeTruthy()

  await expect(page.getByRole('button', { name: 'Logout' })).toBeVisible()
  await expect(page.getByTitle('Language')).toBeVisible()
  await expect(
    page.getByText('No memories yet. Start recording your life story!'),
  ).toBeVisible()

  // Reload: the backend `preferred_language` re-applies English on boot.
  await page.reload()
  await expect(page.getByRole('button', { name: 'Logout' })).toBeVisible()
  await expect(page.getByTitle('Language')).toBeVisible()

  // English UI is active and the backend is `en`, so the fixture prompts match.
  await selectScenario(SCENARIO)
  await page.goto('/record')

  const startButton = page.getByRole('button', { name: 'Start recording' })
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stopButton = page.getByRole('button', { name: 'Stop recording' })
  await expect(stopButton).toBeVisible()

  // Wait for both network outcomes to prove the upload, not just transient UI.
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
    page.getByRole('heading', { name: 'Story Recorded!' }),
  ).toBeVisible()
  await expect(page.getByText(MAIN_TRANSCRIPT_SNIPPET)).toBeVisible()

  // Enter the interview: analyze the Transcript, then generate Q1 in English.
  await page.getByRole('button', { name: 'Continue to Interview' }).click()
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

  await page.getByRole('button', { name: 'End Interview' }).click()
  await expect(
    page.getByRole('heading', { name: 'Interview Complete!' }),
  ).toBeVisible()

  // Completion runs the generator, reviewer, Title, and Time Anchor calls.
  await page.getByRole('button', { name: 'Go to Timeline' }).click()
  await expect(page).toHaveURL(/\/summary\/[^/]+$/)

  const saveButton = page.getByRole('button', {
    name: 'Save & Continue to Timeline',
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
  const startButton = page.getByRole('button', { name: 'Start recording' })
  await expect(startButton).toBeVisible()
  await startButton.click()

  const stopButton = page.getByRole('button', { name: 'Stop recording' })
  await expect(stopButton).toBeVisible()
  await stopButton.click()
}

/** Play the current question with TTS and wait for playback to finish. */
async function playQuestionTts(page: Page) {
  await page.getByRole('button', { name: 'Play Question' }).click()
  await expect(page.getByRole('button', { name: 'Playing...' })).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Play Question' }),
  ).toBeVisible({ timeout: 30_000 })
}
