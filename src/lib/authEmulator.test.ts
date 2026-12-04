import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Auth } from 'firebase/auth'
import * as firebaseAuth from 'firebase/auth'
import { connectToAuthEmulatorIfConfigured } from './authEmulator'

vi.mock('firebase/auth', () => ({
  connectAuthEmulator: vi.fn(),
}))

const auth = {} as Auth

describe('connectToAuthEmulatorIfConfigured', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.mocked(firebaseAuth.connectAuthEmulator).mockReset()
  })

  it('connects to the Auth emulator when the env var is present', () => {
    vi.stubEnv('VITE_AUTH_EMULATOR_HOST', '127.0.0.1:9099')

    connectToAuthEmulatorIfConfigured(auth)

    expect(firebaseAuth.connectAuthEmulator).toHaveBeenCalledWith(
      auth,
      'http://127.0.0.1:9099',
    )
  })

  it('stays inert when the env var is absent', () => {
    vi.stubEnv('VITE_AUTH_EMULATOR_HOST', '')

    connectToAuthEmulatorIfConfigured(auth)

    expect(firebaseAuth.connectAuthEmulator).not.toHaveBeenCalled()
  })
})
