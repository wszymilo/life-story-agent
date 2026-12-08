/**
 * Fake OpenAI proxy control helpers.
 *
 * Specs that trigger AI calls must select a replay scenario first. Selecting a
 * scenario resets the proxy's global replay cursor, so call `selectScenario` at
 * the start of each test, before any AI request. The proxy keeps one cursor for
 * the whole run; a test that advances it will otherwise poison the next test.
 *
 * Defaults to `http://localhost:4010`; override with `E2E_PROXY_URL`.
 */
const PROXY_URL = (
  process.env.E2E_PROXY_URL ?? 'http://localhost:4010'
).replace(/\/+$/, '')

/** Select (and reset the cursor for) a fixture scenario on the fake proxy. */
export async function selectScenario(id: string): Promise<void> {
  const response = await fetch(`${PROXY_URL}/__scenario`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!response.ok) {
    throw new Error(
      `selectScenario(${id}) failed: ${response.status} ${await response.text()}`,
    )
  }
}
