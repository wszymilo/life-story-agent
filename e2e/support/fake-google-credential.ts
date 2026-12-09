/**
 * Browser-side credential sign-in for the offline E2E gate.
 *
 * The Firebase Auth emulator accepts a synthetic Google `id_token` and does not
 * verify its signature, so the setup projects can sign in through the real
 * Firebase JS SDK without the `signInWithPopup` relay that needs gapi from
 * `https://apis.google.com`.
 *
 * This module is imported from `page.evaluate` against the Vite dev server, so
 * it must only use browser APIs. It is test infrastructure; production code
 * still signs in with the real Google popup, which the separate popup project
 * exercises.
 */
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth'
import { auth } from '../../src/lib/firebase'

export interface FakeGoogleAccount {
  /** Emulator provider user id; stable per synthetic account. */
  sub: string
  email: string
  name: string
}

/**
 * Sign the app's Firebase auth instance in with a synthetic Google credential.
 *
 * The emulator parses the synthetic id_token as strict JSON claims and mints a
 * real emulator ID token, so `firebase_token` and downstream API calls work
 * exactly as after the popup flow.
 */
export async function signInWithFakeGoogleCredential(
  account: FakeGoogleAccount,
): Promise<void> {
  const idToken = JSON.stringify({ email_verified: true, ...account })
  await signInWithCredential(auth, GoogleAuthProvider.credential(idToken))
}
