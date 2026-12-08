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

interface SeedStory {
  title: string
  summary: string
  timeAnchorDate: string
  transcripts: string[]
}

const KRAKOW_STORY: SeedStory = {
  title: 'Dzieciństwo w Krakowie',
  timeAnchorDate: '1958-04-12',
  summary:
    'Urodziłem się 12 kwietnia 1958 roku w Krakowie, w rodzinie nauczycielki i pracownika drukarni. Dzieciństwo spędziłem w kamienicy przy ulicy Karmelickiej, gdzie zimą graliśmy w karty przy piecu, a latem biegaliśmy po podwórku aż do zmroku. Mama uczyła mnie czytać, zanim poszedłem do szkoły, a tata przynosił z drukarni zapach farby drukarskiej i stare gazety, z których wycinaliśmy obrazki.\n\n' +
    'Do szkoły podstawowej chodziłem przy ulicy Karmelickiej. Najbardziej lubiłem lekcje historii, bo nauczyciel opowiadał o Wawelu tak, jakby sam tam mieszkał. Wiosną chodziliśmy z klasą na Planty, a w niedzielę z rodzicami na mszę w kościele Mariackim. Pamiętam smak obwarzanka kupowanego przy Kleparzu i dźwięk hejnału z wieży Mariackiej, który wyznaczał rytm naszych poranków.',
  transcripts: [
    'Mieszkaliśmy w kamienicy przy ulicy Karmelickiej w Krakowie. Ojciec pracował w drukarni, mama była nauczycielką. Zimą graliśmy w karty przy piecu, latem bawiliśmy się na podwórku.',
    'Chodziłem do szkoły podstawowej przy ulicy Karmelickiej. Lubiłem historię i nauczyciela, który opowiadał o Wawelu. W niedziele chodziliśmy do kościoła Mariackiego, a wiosną na Planty.',
  ],
}

const GDANSK_STORY: SeedStory = {
  title: 'Praca w Gdańsku',
  timeAnchorDate: '1979-09-01',
  summary:
    'W 1979 roku przeniosłem się do Gdańska, gdzie zacząłem pracę w stoczni jako mechanik. Pracowałem przy remontach statków, a po zmianie wracałem do domu we Wrzeszczu, gdzie czekała na mnie żona i dwoje dzieci. Weekendy spędzaliśmy na plaży w Brzeźnie albo na spacerach po Starym Mieście.\n\n' +
    'Najtrudniejsze były zimowe zmiany, gdy w hali stoczniowej było zimno i ciemno. Koledzy z brygady, zwłaszcza pan Zbigniew, uczyli mnie zawodu i wspierali, gdy pierwszy raz samodzielnie prowadziłem naprawę silnika. W 1980 roku urodziła się córka, a w 1983 syn. Gdańsk nauczył mnie wytrwałości i tego, że ciężka praca ma sens, gdy ma się dla kogo wracać do domu.',
  transcripts: [
    'W 1979 roku zacząłem pracę w stoczni w Gdańsku jako mechanik. Pracowałem przy remontach statków. Mieszkałem z żoną i dziećmi we Wrzeszczu.',
    'Koledzy z brygady, szczególnie pan Zbigniew, uczyli mnie zawodu. Weekendy spędzaliśmy na plaży w Brzeźnie. W 1980 roku urodziła się córka, a w 1983 syn.',
  ],
}

const META_STORY_SOURCES = [KRAKOW_STORY, GDANSK_STORY]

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
  const markdown = await archive.file(markdownNames[0])!.async('string')

  expect(markdown).toContain(`# ${META_TITLE}`)
  expect(markdown).toContain('W 1980 roku urodziła się córka')
  expect(markdown).not.toContain(FABRICATED_PHRASE)

  // The Meta-story also lands on the Timeline.
  await page.goto('/')
  await expect(
    page.getByRole('heading', { level: 3, name: META_TITLE }),
  ).toBeVisible()
})
