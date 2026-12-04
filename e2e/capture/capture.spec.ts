import { expect, test } from '@playwright/test'

// Operator-only capture driver. scripts/e2e.sh starts the stack in capture mode
// and selects the scenario before this spec runs. The persisted setup state
// signs the operator in, so no auth bypass is needed.
test('operator capture session', async ({ page }) => {
  test.setTimeout(0)

  const scenario = process.env.E2E_CAPTURE_SCENARIO ?? '(unknown)'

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
