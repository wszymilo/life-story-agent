/**
 * Persistent marker for Stories completed with an Own-Words Narrative.
 *
 * The backend stores only ciphertext and cannot tell generated prose from the
 * Storyteller's own words, so the client remembers the provenance in
 * localStorage. Persisting it makes the label survive a reload.
 */

const STORAGE_KEY = 'ownWordsEventIds'

function readIds(): string[] {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) {
    throw new Error('Own-words marker must be a JSON array of Story ids')
  }
  return parsed.filter((value): value is string => typeof value === 'string')
}

/** Record that eventId's Narrative is the Storyteller's own words. */
export function markOwnWords(eventId: string): void {
  const ids = new Set(readIds())
  ids.add(eventId)
  localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]))
}

/** Return whether eventId was completed with an Own-Words Narrative. */
export function isOwnWords(eventId: string): boolean {
  return readIds().includes(eventId)
}
