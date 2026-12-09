/**
 * Run-unique synthetic Google identities for the Auth emulator.
 *
 * The offline `setup` sign-in and the non-gating popup test each need a fresh
 * Storyteller per run, so they share this generator instead of repeating the
 * timestamp-plus-random suffix in each of their specs.
 */

export interface SyntheticGoogleIdentity {
  /** Emulator provider user id; stable per synthetic account. */
  sub: string
  email: string
}

/**
 * Build a run-unique synthetic Google identity for the Auth emulator.
 *
 * @param prefix Distinguishes the storyteller, onboarding, and popup accounts.
 * @param workerIndex Keeps parallel workers from colliding.
 */
export function syntheticGoogleIdentity(
  prefix: string,
  workerIndex: number,
): SyntheticGoogleIdentity {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return {
    sub: `google-${workerIndex}-${suffix}`,
    email: `e2e-${prefix}-${workerIndex}-${suffix}@example.com`,
  }
}
