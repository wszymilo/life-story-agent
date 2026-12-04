/**
 * Direct Postgres access for ciphertext-at-rest assertions only.
 *
 * Never seed through SQL: journeys create data through the API so the real
 * encryption and ownership paths stay covered. The E2E stack must be running;
 * call `closeDb()` in `test.afterAll` so Playwright exits cleanly.
 *
 * @example
 * const row = await getStoryRow(seeded.id)
 * expect(row?.title).not.toContain(seeded.plaintextTitle)
 * expect(row?.summary).not.toContain(seeded.plaintextSummary)
 */
import { Pool } from 'pg'

export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgresql://app:devpassword@localhost:5432/life_story_agent_e2e'

export interface StoryRow {
  id: string
  title: string | null
  summary: string | null
  status: string
  time_anchor_date: string | null
  user_id: string
}

let pool: Pool | null = null

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({ connectionString: E2E_DATABASE_URL })
  }
  return pool
}

/** Read the stored Title, Narrative, status, Time Anchor, and owner. */
export async function getStoryRow(id: string): Promise<StoryRow | null> {
  const result = await getPool().query<StoryRow>(
    `SELECT id::text AS id,
            title,
            summary,
            status::text AS status,
            time_anchor_date::text AS time_anchor_date,
            user_id
       FROM events
      WHERE id = $1`,
    [id],
  )
  return result.rows[0] ?? null
}

/** End the shared pool so the Playwright process can exit. */
export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end()
    pool = null
  }
}
