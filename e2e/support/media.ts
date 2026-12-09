/**
 * Fixture-audio recorder installer for E2E replay specs.
 *
 * The app records through `navigator.mediaDevices.getUserMedia` and
 * `MediaRecorder`; there is no file input. The fake OpenAI proxy matches an
 * uploaded multipart file by SHA-256, so a replay spec must make the browser
 * upload the exact fixture `.webm` bytes or the proxy answers with a loud
 * `409 replay_mismatch`.
 *
 * This helper serves each fixture clip at `/__e2e-audio/<scenario>/<clip>.webm`
 * and installs a fake recorder. On each `stop()` the fake recorder downloads the
 * next clip in the queue, emits it through `ondataavailable`, then calls
 * `onstop`. The queue index lives in `sessionStorage`, so it survives the
 * `window.location.reload()` the interview flow performs between answers.
 *
 * Test infrastructure only. Pass clip names in the exact order they are
 * recorded; for `captured-grounded` that is `['main', '001', '002']`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'

const FIXTURES_DIR = path.resolve(
  process.cwd(),
  'e2e',
  'fixtures',
  'openai',
)
const AUDIO_ROUTE_GLOB = '**/__e2e-audio/**'

export interface InstallFixtureRecorderOptions {
  /** Scenario folder under `e2e/fixtures/openai`, e.g. `captured-grounded`. */
  scenario: string
  /** Audio clip names in recording order, without the `.webm` extension. */
  clips: string[]
}

export async function installFixtureRecorder(
  page: Page,
  { scenario, clips }: InstallFixtureRecorderOptions,
): Promise<void> {
  const urlFor = (clip: string) =>
    `/__e2e-audio/${scenario}/${clip}.webm`
  const audioByUrl = new Map<string, Buffer>()
  for (const clip of clips) {
    const file = path.join(
      FIXTURES_DIR,
      scenario,
      'audio',
      `${clip}.webm`,
    )
    audioByUrl.set(urlFor(clip), readFileSync(file))
  }

  await page.route(AUDIO_ROUTE_GLOB, async (route) => {
    const { pathname } = new URL(route.request().url())
    const audio = audioByUrl.get(pathname)
    if (!audio) {
      await route.fulfill({
        status: 404,
        body: `No fixture audio for ${pathname}`,
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'audio/webm',
      body: audio,
    })
  })

  const clipUrls = clips.map(urlFor)
  const indexKey = `__e2eAudioIndex:${scenario}`

  await page.addInitScript(
    (arg) => {
      let index = Number(
        window.sessionStorage.getItem(arg.indexKey) ?? '0',
      )

      const fakeStream = {
        getTracks: () => [{ stop: () => undefined }],
        getAudioTracks: () => [{ stop: () => undefined }],
      }
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: () => Promise.resolve(fakeStream),
      })

      class FakeMediaRecorder {
        static isTypeSupported(type: string): boolean {
          return type === 'audio/webm'
        }

        state: string
        mimeType: string
        ondataavailable: ((event: { data: Blob }) => void) | null
        onstop: (() => void) | null

        constructor(_stream: unknown, options?: { mimeType?: string }) {
          this.state = 'inactive'
          this.mimeType = options?.mimeType ?? 'audio/webm'
          this.ondataavailable = null
          this.onstop = null
        }

        start(): void {
          this.state = 'recording'
        }

        stop(): void {
          if (this.state !== 'recording') return
          this.state = 'inactive'

          const clipUrl = arg.clipUrls[index]
          index += 1
          window.sessionStorage.setItem(arg.indexKey, String(index))
          if (!clipUrl) {
            this.onstop?.()
            return
          }

          void fetch(clipUrl)
            .then((response) => response.arrayBuffer())
            .then((buffer) => {
              this.ondataavailable?.({
                data: new Blob([buffer], { type: this.mimeType }),
              })
              this.onstop?.()
            })
        }
      }

      Object.defineProperty(window, 'MediaRecorder', {
        configurable: true,
        value: FakeMediaRecorder,
      })
    },
    { clipUrls, indexKey },
  )
}
