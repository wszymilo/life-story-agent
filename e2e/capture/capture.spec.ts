import { expect, test } from '@playwright/test'
import { getCurrentIdToken, getStorytellerUid } from '../support/auth'
import { seedCompleteStoryWithTranscripts } from '../support/api'
import { generateKnownKey, seedKeyInIndexedDB } from '../support/crypto'
import { META_STORY_SOURCES } from '../support/meta-story-sources'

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
