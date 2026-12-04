import path from 'node:path'

// The E2E scripts run Playwright from the repository root.
const repoRoot = process.cwd()

export const AUTH_DIR = path.resolve(repoRoot, 'e2e', '.auth')
export const ARTIFACTS_DIR = path.resolve(repoRoot, 'e2e', 'artifacts')
export const STORYTELLER_STATE = path.join(AUTH_DIR, 'storyteller.json')
export const STORYTELLER_META = path.join(AUTH_DIR, 'storyteller.meta.json')
// Signed in, but the profile is incomplete, so the app stays on /onboarding.
export const ONBOARDING_STATE = path.join(AUTH_DIR, 'onboarding.json')
