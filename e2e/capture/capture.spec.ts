import { expect, test } from '@playwright/test'
import { getCurrentIdToken, getStorytellerUid } from '../support/auth'
import { seedCompleteStoryWithTranscripts } from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'

interface SeedStory {
  title: string
  summary: string
  timeAnchorDate: string
  transcripts: string[]
}

// Two-paragraph synthetic sources with supporting transcripts. The meta-story
// generator composes from title, summary, date, and transcripts, so each source
// must carry enough grounded detail to satisfy the grounding reviewer.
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

// Operator-only capture driver. scripts/e2e.sh starts the stack in capture mode
// and selects the scenario before this spec runs. The persisted setup state
// signs the operator in, so no auth bypass is needed.
test('operator capture session', async ({ page }) => {
  test.setTimeout(0)

  const scenario = process.env.E2E_CAPTURE_SCENARIO ?? '(unknown)'

  // Meta-story needs two Complete Source Stories before composition. Seed them
  // with the capture key, inserting encrypted transcripts directly so the
  // capture session records no extra AI calls.
  if (scenario === 'meta-story') {
    await page.goto('/login') // public, does not redirect signed-in users
    const key = generateKnownKey()
    await seedKeyInIndexedDB(page, getStorytellerUid(), key)
    const token = await getCurrentIdToken(page)
    for (const source of META_STORY_SOURCES) {
      await seedCompleteStoryWithTranscripts({
        token,
        key,
        title: source.title,
        summary: source.summary,
        timeAnchorDate: source.timeAnchorDate,
        transcripts: source.transcripts,
        // Replay matches the full meta-generation request, so the seeded Titles
        // must not carry a run-unique suffix.
        uniqueTitle: false,
      })
    }
  }

  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Wyloguj' })).toBeVisible()

  console.log('')
  console.log(`Capture scenario: ${scenario}`)
  console.log('The fake OpenAI proxy is recording this session.')
  console.log(
    'Perform the scripted synthetic story in the browser, then resume or stop ' +
      'the test to finish the capture.',
  )
  console.log('')

  await page.pause()
})
