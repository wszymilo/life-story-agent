import { expect, test } from '@playwright/test'
import {
  getCurrentIdToken,
  getPersistedIdToken,
  getStorytellerUid,
  mintSecondStorytellerToken,
} from '../support/auth'
import {
  deleteStory,
  E2ESeedError,
  getStory,
  listStories,
} from '../support/api'
import { decryptWithKey, generateKnownKey } from '../support/crypto'
import { closeDb, getStoryRow, type StoryRow as DbStoryRow } from '../support/db'
import {
  openStubbedSummary,
  SYNTHETIC_GROUNDED_SUMMARY,
} from '../support/stub-completion'

const STORY_TITLE = 'Sekretny poranek w rodzinnym ogrodzie'
const DISTINCTIVE_PHRASE = 'zapach wilgotnej ziemi'

let ownerToken: string | null = null
let completedStoryId: string | null = null

function assertStoryRow(row: DbStoryRow | null): asserts row is DbStoryRow {
  expect(row).not.toBeNull()
}

test.afterAll(async () => {
  try {
    if (ownerToken && completedStoryId) {
      try {
        await deleteStory(ownerToken, completedStoryId)
      } catch (error) {
        // The journey may already have deleted it; anything else is a defect.
        if (!(error instanceof E2ESeedError) || error.status !== 404) {
          throw error
        }
      }
    }
  } finally {
    await closeDb()
  }
})

test('a UI-completed Story stores ciphertext and stays private', async ({
  page,
}) => {
  // Polish is the product default; keep role names aligned with pl.json.
  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })

  const seededToken = getPersistedIdToken()
  if (!seededToken) {
    throw new Error('Missing firebase_token in the Storyteller storage state')
  }
  ownerToken = seededToken
  const uid = getStorytellerUid()
  const key = generateKnownKey()

  // Summary does the real client-side encryption and calls the real
  // POST /api/events/{id}/narrative. Only the AI completion boundary is stubbed.
  const { story, completion } = await openStubbedSummary(page, {
    token: seededToken,
    key,
    uid,
    title: STORY_TITLE,
    timeAnchorDate: '1948-03-21',
  })
  completedStoryId = story.id

  // The save button only renders after attachNarrative has completed the Story.
  await expect(
    page.getByRole('button', { name: 'Zapisz i przejdź do osi czasu' }),
  ).toBeVisible()
  await expect(page.getByText(completion.summary)).toBeVisible()

  const token = await getCurrentIdToken(page)
  ownerToken = token

  const row = await getStoryRow(story.id)
  assertStoryRow(row)

  // Stored Title and Narrative are ciphertext, never the plaintext.
  expect(row.status).toBe('complete')
  expect(row.title).toBeTruthy()
  expect(row.summary).toBeTruthy()
  expect(row.title).not.toBe(story.plaintextTitle)
  expect(row.title).not.toContain(story.plaintextTitle)
  expect(row.summary).not.toBe(completion.summary)
  expect(row.summary).not.toContain(DISTINCTIVE_PHRASE)

  // Strong proof: the same known key decrypts the stored columns to plaintext.
  expect(await decryptWithKey(row.title ?? '', key)).toBe(story.plaintextTitle)
  expect(await decryptWithKey(row.summary ?? '', key)).toBe(
    completion.summary,
  )
  expect(completion.summary).toBe(SYNTHETIC_GROUNDED_SUMMARY)

  // A second Storyteller cannot read or list the first Storyteller's Story.
  const second = await mintSecondStorytellerToken()

  let ownershipError: unknown
  try {
    await getStory(second.idToken, story.id)
  } catch (error) {
    ownershipError = error
  }
  expect(ownershipError).toBeInstanceOf(E2ESeedError)
  expect(ownershipError).toMatchObject({ status: 404 })

  const secondStories = await listStories(second.idToken)
  expect(secondStories.map((item) => item.id)).not.toContain(story.id)
})
