import { defineConfig, devices } from '@playwright/test'
import { ARTIFACTS_DIR, STORYTELLER_STATE } from './support/paths'

// The capture project is operator-only. Keep it out of the normal replay run.
const captureMode = process.env.E2E_CAPTURE === '1'

export default defineConfig({
  testDir: './specs',
  outputDir: ARTIFACTS_DIR,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    video: 'only-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testDir: './setup',
      testMatch: /.*\.setup\.ts/,
      use: { ...devices['Desktop Chrome'], locale: 'pl-PL' },
    },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        storageState: STORYTELLER_STATE,
        locale: 'pl-PL',
      },
    },
    {
      name: 'mobile-chrome',
      dependencies: ['setup'],
      testMatch: [
        '**/captured-story.spec.ts',
        '**/timeline-detail-delete.spec.ts',
      ],
      use: {
        ...devices['Pixel 7'],
        storageState: STORYTELLER_STATE,
        locale: 'pl-PL',
      },
    },
    ...(captureMode
      ? [
          {
            name: 'capture',
            testDir: './capture',
            dependencies: ['setup'],
            use: {
              ...devices['Desktop Chrome'],
              storageState: STORYTELLER_STATE,
              locale: 'pl-PL',
              headless: false,
            },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'VITE_E2E_HTTP=1 npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
