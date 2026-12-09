/**
 * Playwright test with an optional offline guard.
 *
 * The gating suite must only talk to local hosts (Vite, FastAPI, Postgres, the
 * Auth emulator, the fake OpenAI proxy). When `E2E_OFFLINE=1` (set by
 * `scripts/e2e.sh` for replay runs), an auto fixture aborts every request to a
 * non-local host so a stray `apis.google.com` or similar dependency fails the
 * run instead of silently degrading it. The popup and capture runs leave
 * `E2E_OFFLINE` unset.
 *
 * Specs and setup files import `test` and `expect` from here so the guard is
 * always installed for the run.
 */
import { test as base, expect } from '@playwright/test'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost')
}

export const test = base.extend<{ offlineGuard: void }>({
  offlineGuard: [
    async ({ context }, use) => {
      if (process.env.E2E_OFFLINE === '1') {
        await context.route('**/*', (route) => {
          let hostname: string
          try {
            hostname = new URL(route.request().url()).hostname
          } catch {
            return route.continue()
          }
          if (isLocalHost(hostname)) return route.continue()
          console.warn(
            `[offline guard] blocked external request: ${route.request().url()}`,
          )
          return route.abort('internetdisconnected')
        })
      }
      await use()
    },
    { auto: true },
  ],
})

export { expect }
