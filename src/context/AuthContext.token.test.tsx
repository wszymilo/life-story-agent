import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, act } from '@testing-library/react'
import { AuthProvider } from './AuthContext'
import * as firebase from '../lib/firebase'

vi.mock('../services/user', () => ({
  getUserProfile: vi.fn().mockResolvedValue(null),
  isProfileComplete: vi.fn(),
}))

describe('AuthContext token storage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('stores the Firebase ID token for authenticated API calls', async () => {
    let emit: (user: firebase.User | null) => void = () => {}
    vi.mocked(firebase.onAuthChange).mockImplementation((callback) => {
      emit = callback
      return vi.fn()
    })
    vi.mocked(firebase.getIdToken).mockResolvedValue('firebase-id-token')

    render(
      <AuthProvider>
        <div />
      </AuthProvider>
    )

    await act(async () => {
      emit({ uid: 'u-1' } as firebase.User)
    })

    expect(localStorage.getItem('firebase_token')).toBe('firebase-id-token')
  })
})
