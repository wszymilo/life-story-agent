import { expect, test } from '@playwright/test'
import { scanScreen } from '../support/a11y'
import {
  getPersistedIdToken,
  getStorytellerUid,
} from '../support/auth'
import { deleteStory, E2ESeedError } from '../support/api'
import { generateKnownKey } from '../support/crypto'
import { ONBOARDING_STATE, STORYTELLER_STATE } from '../support/paths'
import { openStubbedSummary } from '../support/stub-completion'

test.describe('login screen', () => {
  // A fresh browser state: no Firebase session and no persisted key.
  test.use({ storageState: { cookies: [], origins: [] } })

  test('meets accessibility requirements', async ({ page }) => {
    await page.goto('/login')
    await expect(
      page.getByRole('button', { name: 'Zaloguj się przez Google' }),
    ).toBeVisible()

    await scanScreen(page, 'login')
  })
})

test.describe('onboarding screen', () => {
  // Signed in with an incomplete profile, so the app stays on /onboarding.
  test.use({ storageState: ONBOARDING_STATE })

  test('meets accessibility requirements', async ({ page }) => {
    await page.goto('/onboarding')
    await expect(
      page.getByLabel('Jak się nazywasz?', { exact: true }),
    ).toBeVisible()

    await scanScreen(page, 'onboarding')
  })
})

test.describe('timeline screen', () => {
  test.use({ storageState: STORYTELLER_STATE })

  test('meets accessibility requirements', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Wyloguj' })).toBeVisible()

    await scanScreen(page, 'timeline')
  })
})

test.describe('recording screen', () => {
  test.use({ storageState: STORYTELLER_STATE })

  test('meets accessibility requirements', async ({ page }) => {
    await page.goto('/record')
    // The encryption-ready record UI, not the "securing" spinner.
    await expect(
      page.getByRole('button', { name: 'Rozpocznij nagrywanie' }),
    ).toBeVisible()

    await scanScreen(page, 'recording')
  })
})

test.describe('summary screen', () => {
  test.use({ storageState: STORYTELLER_STATE })

  let summaryOwnerToken: string | null = null
  let summaryStoryId: string | null = null

  test.afterAll(async () => {
    if (!summaryOwnerToken || !summaryStoryId) return
    try {
      await deleteStory(summaryOwnerToken, summaryStoryId)
    } catch (error) {
      // A failed delete that is not a 404 is a real cleanup defect.
      if (!(error instanceof E2ESeedError) || error.status !== 404) {
        throw error
      }
    }
  })

  test('meets accessibility requirements', async ({ page }) => {
    const token = getPersistedIdToken()
    if (!token) {
      throw new Error('Missing firebase_token in the Storyteller storage state')
    }
    const uid = getStorytellerUid()
    const key = generateKnownKey()
    summaryOwnerToken = token

    const { story } = await openStubbedSummary(page, {
      token,
      key,
      uid,
      title: 'Poranek w rodzinnym ogrodzie',
      timeAnchorDate: '1948-03-21',
    })
    summaryStoryId = story.id

    await expect(
      page.getByRole('button', { name: 'Zapisz i przejdź do osi czasu' }),
    ).toBeVisible()

    await scanScreen(page, 'summary')
  })
})
