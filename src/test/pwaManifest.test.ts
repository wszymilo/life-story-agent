import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const repoRoot = process.cwd()

interface ManifestIcon {
  src: string
  sizes: string
  type: string
}

interface Manifest {
  display: string
  icons: ManifestIcon[]
}

function readManifest(): Manifest {
  const raw = readFileSync(path.join(repoRoot, 'public/manifest.json'), 'utf8')
  return JSON.parse(raw) as Manifest
}

function iconBySrc(icons: ManifestIcon[], src: string): ManifestIcon {
  const icon = icons.find((candidate) => candidate.src === src)
  if (!icon) throw new Error(`manifest does not list ${src}`)
  return icon
}

function readPngSize(filePath: string): { width: number; height: number } {
  const header = readFileSync(filePath).subarray(0, 24)
  const signature = header.subarray(1, 4).toString('ascii')
  if (signature !== 'PNG') throw new Error(`${filePath} is not a PNG file`)
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) }
}

describe('PWA manifest', () => {
  it('links the manifest from index.html', () => {
    const html = readFileSync(path.join(repoRoot, 'index.html'), 'utf8')
    expect(html).toMatch(/<link\s+rel="manifest"\s+href="\/manifest\.json"/)
  })

  it('declares standalone display', () => {
    expect(readManifest().display).toBe('standalone')
  })

  it('lists a 192x192 icon backed by a real 192x192 PNG', () => {
    const icon = iconBySrc(readManifest().icons, '/icon-192.png')
    expect(icon.sizes).toBe('192x192')
    expect(readPngSize(path.join(repoRoot, 'public/icon-192.png'))).toEqual({
      width: 192,
      height: 192,
    })
  })

  it('lists a 512x512 icon backed by a real 512x512 PNG', () => {
    const icon = iconBySrc(readManifest().icons, '/icon-512.png')
    expect(icon.sizes).toBe('512x512')
    expect(readPngSize(path.join(repoRoot, 'public/icon-512.png'))).toEqual({
      width: 512,
      height: 512,
    })
  })
})
