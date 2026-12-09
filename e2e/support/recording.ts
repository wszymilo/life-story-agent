/**
 * Shared recording interactions for the fixture-replay journey specs.
 *
 * Every journey records through the same fake-device controls and the same
 * create-then-upload network round trip. Only the Polish and English labels
 * differ, so each spec supplies a copy object instead of redefining helpers.
 */
import { expect, type Page } from '@playwright/test'
import { expectString, isRecord } from './validation'

export interface RecordingCopy {
  /** Label of the optional Title input on the recording screen. */
  titleLabel: string
  start: string
  stop: string
  playQuestion: string
  playing: string
}

export const POLISH_RECORDING: RecordingCopy = {
  titleLabel: 'Tytuł (opcjonalnie)',
  start: 'Rozpocznij nagrywanie',
  stop: 'Zatrzymaj nagrywanie',
  playQuestion: 'Odtwórz pytanie',
  playing: 'Odtwarzamy...',
}

export const ENGLISH_RECORDING: RecordingCopy = {
  titleLabel: 'Title (optional)',
  start: 'Start recording',
  stop: 'Stop recording',
  playQuestion: 'Play Question',
  playing: 'Playing...',
}

/**
 * The app's own loading gate can briefly precede the record controls on slow
 * mobile runs. Give the start/stop buttons this budget instead of the global
 * expect timeout so a genuine regression still fails fast elsewhere.
 */
export const RECORD_CONTROLS_TIMEOUT_MS = 30_000

export interface RecordInitialStoryOptions {
  copy: RecordingCopy
  /** Fill the optional Title before recording; omitted leaves it empty. */
  title?: string
}

/**
 * Record the initial Story: create it, upload the audio, and return its id.
 *
 * Both network outcomes are awaited so a spec proves the upload rather than
 * trusting transient UI. Callers keep their own heading and Transcript
 * assertions, which are specific to the scenario.
 */
export async function recordInitialStory(
  page: Page,
  { copy, title }: RecordInitialStoryOptions,
): Promise<string> {
  if (title) {
    await page.getByLabel(copy.titleLabel).fill(title)
  }

  const startButton = page.getByRole('button', { name: copy.start })
  await expect(startButton).toBeVisible({ timeout: RECORD_CONTROLS_TIMEOUT_MS })
  await startButton.click()

  const stopButton = page.getByRole('button', { name: copy.stop })
  await expect(stopButton).toBeVisible({ timeout: RECORD_CONTROLS_TIMEOUT_MS })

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

  expect((await uploadResponse).ok()).toBeTruthy()
  return storyId
}

/** Start and stop a recording so the answer uploads; the caller awaits reload. */
export async function recordAnswer(
  page: Page,
  copy: RecordingCopy,
): Promise<void> {
  const startButton = page.getByRole('button', { name: copy.start })
  await expect(startButton).toBeVisible({ timeout: RECORD_CONTROLS_TIMEOUT_MS })
  await startButton.click()

  const stopButton = page.getByRole('button', { name: copy.stop })
  await expect(stopButton).toBeVisible({ timeout: RECORD_CONTROLS_TIMEOUT_MS })
  await stopButton.click()
}

/** Play the current question with TTS and wait for playback to finish. */
export async function playQuestionTts(
  page: Page,
  copy: RecordingCopy,
): Promise<void> {
  await page.getByRole('button', { name: copy.playQuestion }).click()
  await expect(
    page.getByRole('button', { name: copy.playing }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: copy.playQuestion }),
  ).toBeVisible({ timeout: 30_000 })
}
