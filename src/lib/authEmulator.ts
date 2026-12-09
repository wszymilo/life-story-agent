import { connectAuthEmulator, type Auth } from 'firebase/auth'

export function connectToAuthEmulatorIfConfigured(auth: Auth): void {
  const host = import.meta.env.VITE_AUTH_EMULATOR_HOST
  if (!host) return

  connectAuthEmulator(auth, `http://${host}`)
}
