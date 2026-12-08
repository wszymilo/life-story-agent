import { expect, test } from '@playwright/test'
import JSZip from 'jszip'
import { readFile } from 'node:fs/promises'
import { getCurrentIdToken, getStorytellerUid } from '../support/auth'
import {
  deleteStory,
  E2ESeedError,
  seedCompleteStoryWithTranscripts,
} from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'
import { hideEmulatorWarning } from '../support/emulator-warning'
import {
  GDANSK_STORY,
  KRAKOW_STORY,
  META_STORY_SOURCES,
} from '../support/meta-story-sources'
import { selectScenario } from '../support/scenario'

/**
 * Meta-story journey, fully offline against committed fixtures: seed two
 * Complete Source Stories, compose them through the real Timeline UI and the
 * Generator-Reviewer path, land on the new Meta-story with provenance, and
 * download a ZIP built client-side.
 *
 * The two sources must match the fixture capture exactly (same Titles, dates,
 * summaries, and transcripts, Kraków first then Gdańsk), because replay matches
 * the full meta-generation request.
 */
const SCENARIO = 'meta-story'
const META_TITLE =
  'Z Krakowa do Gdańska: Życie mechanika i wspomnienia z dzieciństwa'

// A distinctive phrase from the first (rejected, ungrounded) generated draft.
// The grounded Narrative must not carry it into the exported archive.
const FABRICATED_PHRASE = 'Jej głos był jak melodia'

let cleanupToken: string | null = null
const cleanupStoryIds: string[] = []

test.afterAll(async () => {
  if (!cleanupToken) return
  for (const id of cleanupStoryIds) {
    try {
      await deleteStory(cleanupToken, id)
    } catch (error) {
      // A failed run may leave Stories; anything other than 404 is a defect.
      if (!(error instanceof E2ESeedError) || error.status !== 404) {
        throw error
      }
    }
  }
})

test('composes a Meta-story from two sources and exports a ZIP', async ({
  page,
}) => {
  // Polish is the product default; keep role names aligned with pl.json.
  await page.addInitScript(() => {
    window.localStorage.setItem('i18nextLng', 'pl')
  })
  await hideEmulatorWarning(page)

  // Select the scenario once, before any AI call; it resets the global cursor.
  await selectScenario(SCENARIO)

  const uid = getStorytellerUid()
  const key = generateKnownKey()

  // Seed the known key before useEncryption mounts so decryption uses it.
  await page.goto('/login')
  await seedKeyInIndexedDB(page, uid, key)
  cleanupToken = await getCurrentIdToken(page)

  // Insert the two sources in fixture order: Kraków then Gdańsk. Plain Titles
  // (no run-unique suffix) keep the meta-generation request byte-compatible.
  for (const source of META_STORY_SOURCES) {
    const story = await seedCompleteStoryWithTranscripts({
      token: cleanupToken,
      key,
      title: source.title,
      summary: source.summary,
      timeAnchorDate: source.timeAnchorDate,
      transcripts: source.transcripts,
      uniqueTitle: false,
    })
    cleanupStoryIds.push(story.id)
  }

  await page.goto('/')
  await expect(
    page.getByRole('heading', { level: 3, name: KRAKOW_STORY.title }),
  ).toBeVisible()
  await expect(
    page.getByRole('heading', { level: 3, name: GDANSK_STORY.title }),
  ).toBeVisible()

  // Enter multi-select and pick Kraków first, then Gdańsk. Insertion order is
  // the selection order the backend uses to build the meta-generation request.
  await page.getByRole('button', { name: 'Wybierz' }).click()
  await page
    .getByRole('checkbox', { name: `Wybierz: ${KRAKOW_STORY.title}` })
    .check()
  await page
    .getByRole('checkbox', { name: `Wybierz: ${GDANSK_STORY.title}` })
    .check()

  await page.getByRole('button', { name: 'Połącz 2 historie' }).click()

  // The app runs the 7 fixture chat calls and navigates to the new Meta-story.
  await expect(page).toHaveURL(/\/event\/[^/]+$/)
  const metaStoryId = new URL(page.url()).pathname.split('/').pop()
  if (!metaStoryId) throw new Error('Meta-story id missing from the URL')
  cleanupStoryIds.push(metaStoryId)

  await expect(
    page.getByRole('heading', { level: 1, name: META_TITLE }),
  ).toBeVisible({ timeout: 30_000 })
  await expect(
    page.getByText('Urodził się 12 kwietnia 1958 roku w Krakowie'),
  ).toBeVisible()

  // Provenance: the Meta-story links to both Source Stories.
  await expect(
    page.getByRole('heading', { level: 2, name: 'Historie źródłowe' }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: KRAKOW_STORY.title }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: GDANSK_STORY.title }),
  ).toBeVisible()

  // Export: the archive is assembled client-side, so a Playwright download
  // event proves the browser built and served a valid ZIP.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Eksportuj' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/\.zip$/)

  const downloadPath = await download.path()
  if (!downloadPath) throw new Error('Export download has no local path')
  const archive = await JSZip.loadAsync(await readFile(downloadPath))

  const markdownNames = Object.keys(archive.files).filter((name) =>
    name.endsWith('.md'),
  )
  expect(markdownNames).toHaveLength(1)
  const markdownFile = archive.file(markdownNames[0])
  if (!markdownFile) throw new Error('Exported Markdown entry is missing')
  const markdown = await markdownFile.async('string')

  expect(markdown).toContain(`# ${META_TITLE}`)
  expect(markdown).toContain('W 1980 roku urodziła się córka')
  expect(markdown).not.toContain(FABRICATED_PHRASE)

  // The Meta-story also lands on the Timeline, and opening it from there proves
  // the same provenance the detail screen showed right after composition.
  await page.goto('/')
  const metaHeading = page.getByRole('heading', {
    level: 3,
    name: META_TITLE,
  })
  await expect(metaHeading).toBeVisible()
  await metaHeading.click()
  await expect(page).toHaveURL(new RegExp(`/event/${metaStoryId}$`))
  await expect(
    page.getByRole('heading', { level: 2, name: 'Historie źródłowe' }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: KRAKOW_STORY.title }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: GDANSK_STORY.title }),
  ).toBeVisible()
})
