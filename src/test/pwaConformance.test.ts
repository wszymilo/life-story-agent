import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import path from 'node:path'

const repoRoot = process.cwd()

interface ForbiddenPattern {
  label: string
  pattern: RegExp
}

const FORBIDDEN_SOURCE_PATTERNS: ForbiddenPattern[] = [
  { label: 'service-worker registration', pattern: /navigator\.serviceWorker|serviceWorker\.register/ },
  { label: 'Cache API usage', pattern: /\bcaches\s*\./ },
  { label: 'offline handler', pattern: /onoffline|addEventListener\s*\(\s*['"]offline['"]/ },
  { label: 'push API', pattern: /PushManager|pushManager|Notification\.requestPermission/ },
]

const PRODUCTION_FILES = ['index.html', 'vite.config.ts']
const PRODUCTION_DIRS = ['src', 'public']
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.git', '.venv'])
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.html', '.json', '.css'])
const NATIVE_TREE_NAMES = ['android', 'ios']

function isTestFile(filePath: string): boolean {
  const relative = path.relative(repoRoot, filePath)
  return relative.startsWith(`src${path.sep}test${path.sep}`) || /\.(test|spec)\./.test(path.basename(filePath))
}

function collectSourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry)
    if (statSync(fullPath).isDirectory()) {
      if (!SKIPPED_DIRS.has(entry)) files.push(...collectSourceFiles(fullPath))
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry)) && !isTestFile(fullPath)) {
      files.push(fullPath)
    }
  }
  return files
}

function productionSourceFiles(): string[] {
  const rootFiles = PRODUCTION_FILES.map((file) => path.join(repoRoot, file)).filter(existsSync)
  const nestedFiles = PRODUCTION_DIRS.flatMap((dir) => collectSourceFiles(path.join(repoRoot, dir)))
  return [...rootFiles, ...nestedFiles]
}

function findForbiddenUsages(label: string, content: string): string[] {
  return FORBIDDEN_SOURCE_PATTERNS.filter(({ pattern }) => pattern.test(content)).map(
    ({ label: patternLabel }) => `${label}: ${patternLabel}`,
  )
}

function findNativeViolations(rootEntries: string[], dependencyNames: string[]): string[] {
  const violations: string[] = []
  for (const tree of NATIVE_TREE_NAMES) {
    if (rootEntries.includes(tree)) violations.push(`${tree}/ directory`)
  }
  for (const entry of rootEntries) {
    if (/^capacitor\.config\./.test(entry)) violations.push(entry)
  }
  for (const name of dependencyNames) {
    if (name.startsWith('@capacitor/') || name === 'react-native') {
      violations.push(`${name} dependency`)
    }
  }
  return violations
}

function repositoryNativeViolations(): string[] {
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  const dependencyNames = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
  return findNativeViolations(readdirSync(repoRoot), dependencyNames)
}

describe('PWA static conformance guard', () => {
  it('shipped source has no service worker, cache, offline handler, or push API', () => {
    const violations = productionSourceFiles().flatMap((file) =>
      findForbiddenUsages(path.relative(repoRoot, file), readFileSync(file, 'utf8')),
    )
    expect(violations).toEqual([])
  })

  it('repository has no native project tree', () => {
    expect(repositoryNativeViolations()).toEqual([])
  })
})

describe('forbidden usage detection', () => {
  it.each([
    "navigator.serviceWorker.register('/sw.js')",
    "caches.open('shell')",
    "window.addEventListener('offline', onOffline)",
    'self.onoffline = handler',
    'new PushManager()',
    'navigator.pushManager',
    'Notification.requestPermission()',
  ])('flags %s', (snippet) => {
    expect(findForbiddenUsages('app.ts', snippet)).toHaveLength(1)
  })

  it('ignores prose mentions in comments', () => {
    expect(findForbiddenUsages('app.ts', '// no service worker, cache, or push here')).toEqual([])
  })
})

describe('native tree detection', () => {
  it('flags native directories, capacitor config, and wrapper dependencies', () => {
    const violations = findNativeViolations(
      ['android', 'ios', 'capacitor.config.ts', 'src'],
      ['@capacitor/core', 'react-native'],
    )
    expect(violations).toEqual([
      'android/ directory',
      'ios/ directory',
      'capacitor.config.ts',
      '@capacitor/core dependency',
      'react-native dependency',
    ])
  })

  it('accepts a web-only tree', () => {
    expect(findNativeViolations(['src', 'public'], ['react', 'vite'])).toEqual([])
  })
})
