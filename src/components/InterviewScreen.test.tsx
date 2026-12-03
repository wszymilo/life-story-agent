import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InterviewScreen } from './InterviewScreen'

const mockAnalyzeEvent = vi.fn()
const mockGenerateFollowUp = vi.fn()
const mockGetEventWithQuestions = vi.fn()
const mockGenerateTTS = vi.fn()
const mockAddRecording = vi.fn()
const mockCreateQuestion = vi.fn()
const mockNavigate = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({ eventId: 'evt-1' }),
}))

vi.mock('../services/interview', () => ({
  analyzeEvent: (...args: unknown[]) => mockAnalyzeEvent(...args),
  generateFollowUp: (...args: unknown[]) => mockGenerateFollowUp(...args),
  getEventWithQuestions: (...args: unknown[]) => mockGetEventWithQuestions(...args),
  generateTTS: (...args: unknown[]) => mockGenerateTTS(...args),
  createQuestion: (...args: unknown[]) => mockCreateQuestion(...args),
}))

vi.mock('../services/events', () => ({
  addRecording: (...args: unknown[]) => mockAddRecording(...args),
}))

vi.mock('../hooks/useEncryption', () => ({
  useEncryption: vi.fn(() => ({ key: 'mock-key' as unknown as CryptoKey, isReady: true, isGenerating: false, error: null })),
}))

vi.mock('../lib/crypto', () => ({
  encrypt: vi.fn(async (text: string) => `enc:${text}`),
  decrypt: vi.fn(async (text: string) => text.replace(/^enc:/, '')),
}))

describe('InterviewScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockNavigate.mockClear()
    mockCreateQuestion.mockResolvedValue({ id: 'q-stored', sequence_order: 1, created_at: new Date().toISOString() })
  })

  it('shows loading or analyzing state initially', async () => {
    mockGetEventWithQuestions.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ id: 'evt-1', title: 'Test', follow_up_questions: [] }), 100))
    )

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByText(/loading|analyzing/i)).toBeInTheDocument()
      },
      { timeout: 100 }
    )
  })

  it('shows analyzing state', async () => {
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'Test',
      follow_up_questions: [],
    })
    mockAnalyzeEvent.mockResolvedValueOnce({
      extracted_time: '1990',
      extracted_place: 'Warsaw',
      people: [],
      key_events: [],
      themes: [],
      summary: 'Summary',
    })
    mockGenerateFollowUp.mockResolvedValueOnce({
      id: 'q-1',
      event_id: 'evt-1',
      question_text: 'What happened next?',
      was_answered: false,
      sequence_order: 1,
      created_at: new Date().toISOString(),
    })

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByText('Analyzing your story...')).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('shows question when ready', async () => {
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      time_anchor: '1990',
      time_anchor_date: null,
      place: 'Warsaw',
      status: 'recording',
      summary: null,
      created_at: new Date().toISOString(),
      follow_up_questions: [
        {
          id: 'q-1',
          event_id: 'evt-1',
          question_text: 'Tell me more about your childhood?',
          was_answered: false,
          audio_url: null,
          sequence_order: 1,
          created_at: new Date().toISOString(),
        },
      ],
    })

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByText('Follow-up Question')).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('shows the complete screen only after the explicit end-interview button', async () => {
    const user = userEvent.setup()
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      time_anchor: null,
      time_anchor_date: null,
      place: null,
      status: 'recording',
      summary: null,
      created_at: new Date().toISOString(),
      follow_up_questions: [
        {
          id: 'q-1',
          event_id: 'evt-1',
          question_text: 'enc:Question?',
          was_answered: false,
          audio_url: null,
          sequence_order: 1,
          created_at: new Date().toISOString(),
        },
      ],
    })

    render(<InterviewScreen />)

    const end = await screen.findByRole('button', { name: /end interview/i })
    await user.click(end)

    expect(screen.getByText('Interview Complete!')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /go to timeline/i }))
    expect(mockNavigate).toHaveBeenCalledWith('/summary/evt-1')
  })

  it('shows error state on failure', async () => {
    mockGetEventWithQuestions.mockRejectedValueOnce(new Error('Failed to load'))

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByText('Something went wrong')).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('has skip and next question buttons', async () => {
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      time_anchor: null,
      time_anchor_date: null,
      place: null,
      status: 'recording',
      summary: null,
      created_at: new Date().toISOString(),
      follow_up_questions: [
        {
          id: 'q-1',
          event_id: 'evt-1',
          question_text: 'Question?',
          was_answered: false,
          audio_url: null,
          sequence_order: 1,
          created_at: new Date().toISOString(),
        },
      ],
    })

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: /next question/i })).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('has end interview button', async () => {
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      time_anchor: null,
      time_anchor_date: null,
      place: null,
      status: 'recording',
      summary: null,
      created_at: new Date().toISOString(),
      follow_up_questions: [
        {
          id: 'q-1',
          event_id: 'evt-1',
          question_text: 'Question?',
          was_answered: false,
          audio_url: null,
          sequence_order: 1,
          created_at: new Date().toISOString(),
        },
      ],
    })

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByRole('button', { name: /end interview/i })).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('shows initial story recording prompt when no questions exist', async () => {
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      time_anchor: null,
      time_anchor_date: null,
      place: null,
      status: 'recording',
      summary: null,
      created_at: new Date().toISOString(),
      follow_up_questions: [],
    })
    mockAnalyzeEvent.mockResolvedValueOnce({
      extracted_time: null,
      extracted_place: null,
      people: [],
      key_events: [],
      themes: [],
      summary: null,
    })
    mockGenerateFollowUp.mockResolvedValueOnce({
      id: 'q-new',
      event_id: 'evt-1',
      question_text: 'What is your earliest memory?',
      was_answered: false,
      sequence_order: 1,
      created_at: new Date().toISOString(),
    })

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByText(/Tap the red circle to start recording/i)).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('handles error when getEventWithQuestions fails', async () => {
    mockGetEventWithQuestions.mockRejectedValueOnce(new Error('Network error'))

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByText(/something went wrong/i)).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
  })

  it('resumes a stored unanswered question without regenerating it', async () => {
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      time_anchor: null,
      time_anchor_date: null,
      place: null,
      status: 'recording',
      summary: null,
      created_at: new Date().toISOString(),
      recordings: [],
      follow_up_questions: [
        {
          id: 'q-stored',
          event_id: 'evt-1',
          question_text: 'enc:Stored question?',
          was_answered: false,
          audio_url: null,
          sequence_order: 1,
          created_at: new Date().toISOString(),
        },
      ],
    })

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(screen.getByText('Stored question?')).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
    expect(mockAnalyzeEvent).not.toHaveBeenCalled()
    expect(mockGenerateFollowUp).not.toHaveBeenCalled()
    expect(mockCreateQuestion).not.toHaveBeenCalled()
  })

  it('generates the next question when every stored question is answered', async () => {
    mockGetEventWithQuestions.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'My Story',
      time_anchor: null,
      time_anchor_date: null,
      place: null,
      status: 'recording',
      summary: null,
      created_at: new Date().toISOString(),
      recordings: [],
      follow_up_questions: [
        {
          id: 'q-1',
          event_id: 'evt-1',
          question_text: 'enc:Answered question?',
          was_answered: true,
          audio_url: 'https://example.com/audio.webm',
          sequence_order: 1,
          created_at: new Date().toISOString(),
        },
      ],
    })
    mockGenerateFollowUp.mockResolvedValueOnce({
      question_text: 'What happened next?',
      question_type: 'follow_up',
    })

    render(<InterviewScreen />)

    await waitFor(
      () => {
        expect(mockGenerateFollowUp).toHaveBeenCalled()
      },
      { timeout: 2000 }
    )
    expect(screen.getByText('What happened next?')).toBeInTheDocument()
  })
})
