import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { SummaryScreen } from './SummaryScreen'

const mockCompleteEvent = vi.fn()
const mockGetEvent = vi.fn()
const mockUpdateEvent = vi.fn()
const mockAttachNarrative = vi.fn()
const mockGenerateTTS = vi.fn()
const mockGetEventWithQuestions = vi.fn()
const mockNavigate = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ eventId: 'evt-1' }),
}))

vi.mock('../services/events', () => ({
  completeEvent: (...args: unknown[]) => mockCompleteEvent(...args),
  getEvent: (...args: unknown[]) => mockGetEvent(...args),
  updateEvent: (...args: unknown[]) => mockUpdateEvent(...args),
  attachNarrative: (...args: unknown[]) => mockAttachNarrative(...args),
}))

vi.mock('../services/interview', () => ({
  generateTTS: (...args: unknown[]) => mockGenerateTTS(...args),
  getEventWithQuestions: (...args: unknown[]) => mockGetEventWithQuestions(...args),
}))

vi.mock('../hooks/useEncryption', () => ({
  useEncryption: vi.fn(() => ({ key: 'mock-key' as unknown as CryptoKey, isReady: true, isGenerating: false, error: null })),
}))

vi.mock('../lib/crypto', () => ({
  encrypt: vi.fn(async (text: string) => `enc:${text}`),
  decrypt: vi.fn(async (text: string) => text.replace(/^enc:/, '')),
}))

describe('SummaryScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockNavigate.mockClear()
    mockGetEvent.mockResolvedValue({ id: 'evt-1', title: 'My Story', summary: null, status: 'recording', recordings: [], follow_up_questions: [] })
    mockGetEventWithQuestions.mockResolvedValue({ id: 'evt-1', title: 'My Story', summary: null, status: 'recording', recordings: [], follow_up_questions: [] })
    mockAttachNarrative.mockResolvedValue({ id: 'evt-1', title: 'enc:My Story', summary: 'enc:Test', status: 'complete' })
  })

  it('shows loading state initially', async () => {
    mockCompleteEvent.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ id: 'evt-1', title: 'My Story', summary: 'Test' }), 100))
    )

    render(<SummaryScreen />)

    expect(screen.getByText('Generating your story summary...')).toBeInTheDocument()
  })

  it('attaches the narrative instead of updating the event', async () => {
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      summary: 'Narrative text',
      status: 'complete',
      time_anchor_date: null,
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(mockAttachNarrative).toHaveBeenCalled()
      },
      { timeout: 2000 }
    )
    expect(mockUpdateEvent).not.toHaveBeenCalled()
    expect(mockAttachNarrative).toHaveBeenCalledWith('evt-1', {
      title: 'enc:My Story',
      summary: 'enc:Narrative text',
      time_anchor_date: null,
    })
  })

  it('renders the narrative as read-only text', async () => {
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      summary: 'This is my life story about growing up in Warsaw.',
      status: 'complete',
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(
          screen.getByText('This is my life story about growing up in Warsaw.')
        ).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument()
  })

  it('shows summary when ready', async () => {
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      summary: 'This is my life story about growing up in Warsaw.',
      status: 'completed',
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(screen.getByText('My Story')).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('shows error state on failure', async () => {
    mockCompleteEvent.mockRejectedValueOnce(new Error('Failed to generate'))

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('has listen button when ready', async () => {
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      summary: 'Summary',
      status: 'completed',
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: /listen to summary/i })).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('has save and continue button', async () => {
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      summary: 'Summary',
      status: 'completed',
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: /save & continue/i })).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })
})