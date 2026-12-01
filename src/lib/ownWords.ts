/**
 * Session-scoped marker for Stories completed with an Own-Words Narrative.
 *
 * The backend stores only ciphertext and cannot tell generated prose from the
 * Storyteller's own words, so the client remembers the provenance for the
 * current tab to label the UI and export.
 */

const STORAGE_KEY = 'ownWordsEventIds'

function readIds(): string[] {
  const raw = sessionStorage.getItem(STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : []
  } catch {
    return []
  }
}

export function markOwnWords(eventId: string): void {
  const ids = new Set(readIds())
  ids.add(eventId)
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]))
}

export function isOwnWords(eventId: string): boolean {
  return readIds().includes(eventId)
}
