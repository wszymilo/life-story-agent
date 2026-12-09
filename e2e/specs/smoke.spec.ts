import { expect, test } from '../support/test'

test('authenticated Storyteller reaches the Timeline', async ({ page }) => {
  await page.goto('/')

  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: 'Wyloguj' })).toBeVisible()
})
