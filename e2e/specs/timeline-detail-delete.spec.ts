import { expect, test } from '@playwright/test'
import { getCurrentIdToken, getStorytellerUid } from '../support/auth'
import {
  deleteStory,
  E2ESeedError,
  seedCompleteStory,
  type SeededStory,
} from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'
import { hideEmulatorWarning } from '../support/emulator-warning'

const EARLY_TITLE = 'Wczesne dzieciństwo w Krakowie'
const EARLY_SUMMARY =
  'Syntetyczne wspomnienie o dzieciństwie i pierwszej szkole w Krakowie.'
const LATE_TITLE = 'Praca i rodzina w Gdańsku'
const LATE_SUMMARY =
  'Syntetyczne wspomnienie o pracy w stoczni i życiu rodzinnym w Gdańsku.'
const UNDATED_TITLE = 'Wspomnienie bez daty'
const UNDATED_SUMMARY =
  'Syntetyczne wspomnienie zapisane bez Kotwicy Czasu.'

let seededStories: SeededStory[] = []
let cleanupToken: string | null = null

test.afterAll(async () => {
  if (!cleanupToken) return
  for (const story of seededStories) {
    try {
      await deleteStory(cleanupToken, story.id)
    } catch (error) {
      // The journey may already have deleted it; anything else is a defect.
      if (!(error instanceof E2ESeedError) || error.status !== 404) {
        throw error
      }
    }
  }
})

test('Timeline orders Stories by Time Anchor and deletes after confirmation', async ({
  page,
}) => {
  // Polish is the product default; keep role names aligned with pl.json.
  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })
  await hideEmulatorWarning(page)

  const uid = getStorytellerUid()
  const key = generateKnownKey()

  // Seed the known key before the app mounts useEncryption so decryption uses
  // exactly this key. /login is public and does not redirect signed-in users.
  await page.goto('/login')
  await seedKeyInIndexedDB(page, uid, key)
  const token = await getCurrentIdToken(page)
  cleanupToken = token

  const early = await seedCompleteStory({
    token,
    key,
    title: EARLY_TITLE,
    summary: EARLY_SUMMARY,
    timeAnchorDate: '1960-01-01',
  })
  const late = await seedCompleteStory({
    token,
    key,
    title: LATE_TITLE,
    summary: LATE_SUMMARY,
    timeAnchorDate: '1980-06-15',
  })
  const undated = await seedCompleteStory({
    token,
    key,
    title: UNDATED_TITLE,
    summary: UNDATED_SUMMARY,
  })
  seededStories = [early, late, undated]

  await page.goto('/')

  const storyHeadings = page.getByRole('heading', { level: 3 })
  const earlyHeading = page.getByRole('heading', {
    level: 3,
    name: early.plaintextTitle,
  })
  const lateHeading = page.getByRole('heading', {
    level: 3,
    name: late.plaintextTitle,
  })
  const undatedHeading = page.getByRole('heading', {
    level: 3,
    name: undated.plaintextTitle,
  })

  await expect(earlyHeading).toBeVisible()
  await expect(lateHeading).toBeVisible()
  await expect(undatedHeading).toBeVisible()

  // Assert the relative order of our uniquely titled Stories only. Other
  // Stories may exist, so no global position or count is asserted.
  const renderedTitles = (await storyHeadings.allInnerTexts()).map((title) =>
    title.trim(),
  )
  const indexOf = (title: string) => renderedTitles.indexOf(title)
  expect(indexOf(early.plaintextTitle)).toBeGreaterThanOrEqual(0)
  expect(indexOf(late.plaintextTitle)).toBeGreaterThan(
    indexOf(early.plaintextTitle),
  )
  expect(indexOf(undated.plaintextTitle)).toBeGreaterThan(
    indexOf(late.plaintextTitle),
  )

  // Opening a Story shows its Title and Narrative.
  await earlyHeading.click()
  await expect(page).toHaveURL(new RegExp(`/event/${early.id}$`))
  await expect(
    page.getByRole('heading', { level: 1, name: early.plaintextTitle }),
  ).toBeVisible()
  await expect(page.getByText(early.plaintextSummary)).toBeVisible()

  // Delete requires explicit confirmation: cancel first, Story stays.
  await page.getByRole('button', { name: 'Usuń' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole('heading', { name: 'Usuń wspomnienie' }),
  ).toBeVisible()

  await dialog.getByRole('button', { name: 'Anuluj' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/event/${early.id}$`))
  await expect(
    page.getByRole('heading', { level: 1, name: early.plaintextTitle }),
  ).toBeVisible()

  // Confirmed delete removes the Story from the Timeline.
  await page.getByRole('button', { name: 'Usuń' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Usuń' }).click()

  await expect(page).toHaveURL(/\/$/)
  await expect(
    page.getByRole('heading', { level: 3, name: early.plaintextTitle }),
  ).toHaveCount(0)
})
