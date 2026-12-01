import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TimelineScreen } from './TimelineScreen'
import { EventData } from '../services/events'

const mockListEvents = vi.fn()
const mockNavigate = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('../services/events', () => ({
  listEvents: (...args: unknown[]) => mockListEvents(...args),
  getEvent: vi.fn(),
  createEvent: vi.fn(),
  attachNarrative: vi.fn(),
  generateMetaStory: vi.fn(),
}))

vi.mock('../services/evaluation', () => ({
  storeEvaluationScores: vi.fn(),
}))

vi.mock('../services/user', () => ({
  updatePreferredLanguage: vi.fn(),
}))

vi.mock('../services/auth', () => ({
  signOut: vi.fn(),
}))

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    profile: { preferred_language: 'en', is_admin: false },
    refreshProfile: vi.fn(),
  }),
}))

vi.mock('../hooks/useEncryption', () => {
  const key = {}
  return { useEncryption: () => ({ key, isReady: true }) }
})

vi.mock('../lib/crypto', () => ({
  encrypt: vi.fn(async (text: string) => `enc:${text}`),
  decrypt: vi.fn(async (text: string) => text.replace(/^enc:/, '')),
}))

function makeEvent(overrides: Partial<EventData> = {}): EventData {
  return {
    id: 'evt-1',
    user_id: 'user-1',
    title: 'enc:A Story',
    time_anchor: null,
    time_anchor_date: null,
    place: null,
    status: 'complete',
    summary: null,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('TimelineScreen multi-select', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('offers only Complete Stories for selection and counts only those', async () => {
    mockListEvents.mockResolvedValueOnce([
      makeEvent({ id: 'evt-1', title: 'enc:Alpha' }),
      makeEvent({ id: 'evt-2', title: 'enc:Beta' }),
      makeEvent({ id: 'evt-3', title: 'enc:Draft', status: 'draft' }),
    ])

    render(<TimelineScreen />)

    await screen.findByText('Alpha')
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(2)

    fireEvent.click(screen.getByLabelText('Select: Alpha'))
    fireEvent.click(screen.getByLabelText('Select: Beta'))

    expect(screen.getByText('Combine 2 Stories')).toBeInTheDocument()
    expect(screen.queryByLabelText('Select: Draft')).not.toBeInTheDocument()
  })
})
