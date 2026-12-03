import { describe, expect, it } from 'vitest'
import en from '../i18n/locales/en.json'
import pl from '../i18n/locales/pl.json'

interface LocaleTree {
  [key: string]: string | LocaleTree
}

function flattenKeys(tree: LocaleTree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof value === 'string' ? [path] : flattenKeys(value, path)
  })
}

describe('i18n locale keys', () => {
  it('keeps en.json and pl.json key sets identical', () => {
    const enKeys = new Set(flattenKeys(en))
    const plKeys = new Set(flattenKeys(pl))

    const missingInPl = [...enKeys].filter((key) => !plKeys.has(key)).sort()
    const missingInEn = [...plKeys].filter((key) => !enKeys.has(key)).sort()

    expect({ missingInPl, missingInEn }).toEqual({
      missingInPl: [],
      missingInEn: [],
    })
  })
})
