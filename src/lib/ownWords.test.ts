import { describe, it, expect, beforeEach, vi } from 'vitest'
import { markOwnWords, isOwnWords } from './ownWords'

describe('ownWords', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    vi.resetModules()
  })

  it('reports marked Stories as own words', () => {
    markOwnWords('evt-1')

    expect(isOwnWords('evt-1')).toBe(true)
    expect(isOwnWords('evt-2')).toBe(false)
  })

  it('persists the marker in localStorage so it survives a reload', async () => {
    markOwnWords('evt-1')

    const stored = localStorage.getItem('ownWordsEventIds')
    expect(stored).toBe(JSON.stringify(['evt-1']))
    expect(sessionStorage.getItem('ownWordsEventIds')).toBeNull()

    vi.resetModules()
    const reloaded = await import('./ownWords')
    expect(reloaded.isOwnWords('evt-1')).toBe(true)
  })

  it('throws on a corrupt marker instead of hiding the bug', () => {
    localStorage.setItem('ownWordsEventIds', '{not json')

    expect(() => isOwnWords('evt-1')).toThrow()
  })

  it('throws when the marker is not a JSON array', () => {
    localStorage.setItem('ownWordsEventIds', JSON.stringify({ ids: ['evt-1'] }))

    expect(() => isOwnWords('evt-1')).toThrow()
  })
})
