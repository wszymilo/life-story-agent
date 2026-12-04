import { describe, it, expect, vi, beforeEach } from 'vitest'
import { StrictMode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SummaryScreen } from './SummaryScreen'
import {
  NarrativeUngroundedError,
  NarrativeUngroundedDetail,
} from '../services/events'

function refusal(
  overrides: Partial<NarrativeUngroundedDetail> = {}
): NarrativeUngroundedError {
  return new NarrativeUngroundedError({
    code: 'narrative_ungrounded',
    attempts: 3,
    retries: 2,
    material: { transcripts: 1, answers: 2 },
    reason: 'grounding_failed',
    suggested_title: 'Childhood on the farm',
    suggested_time_anchor: '1948-01-01',
    ...overrides,
  })
}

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

vi.mock('../services/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/events')>()
  return {
    ...actual,
    completeEvent: (...args: unknown[]) => mockCompleteEvent(...args),
    getEvent: (...args: unknown[]) => mockGetEvent(...args),
    updateEvent: (...args: unknown[]) => mockUpdateEvent(...args),
    attachNarrative: (...args: unknown[]) => mockAttachNarrative(...args),
  }
})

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

  it('completes and attaches the narrative once when effects run twice', async () => {
    mockCompleteEvent.mockResolvedValue({
      id: 'evt-1',
      title: 'My Story',
      summary: 'Narrative text',
      status: 'complete',
      time_anchor_date: null,
    })

    render(
      <StrictMode>
        <SummaryScreen />
      </StrictMode>
    )

    await waitFor(() => {
      expect(mockAttachNarrative).toHaveBeenCalledTimes(1)
    })
    expect(mockCompleteEvent).toHaveBeenCalledTimes(1)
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

  it('shows a refusal with two actions and no retry', async () => {
    mockCompleteEvent.mockRejectedValueOnce(refusal())

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(
          screen.getByRole('button', { name: /end with my own words/i })
        ).toBeInTheDocument()
      },
      { timeout: 2000 }
    )
    expect(
      screen.getByRole('button', { name: /leave as draft/i })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(mockAttachNarrative).not.toHaveBeenCalled()
  })

  it('leaves the story as a draft without attaching', async () => {
    const user = userEvent.setup()
    mockCompleteEvent.mockRejectedValueOnce(refusal())

    render(<SummaryScreen />)

    const leave = await screen.findByRole('button', { name: /leave as draft/i })
    await user.click(leave)

    expect(mockNavigate).toHaveBeenCalledWith('/')
    expect(mockAttachNarrative).not.toHaveBeenCalled()
  })

  it('assembles the own-words narrative from transcript and Q&A in order', async () => {
    const user = userEvent.setup()
    const recordings = [
      {
        id: 'rec-1',
        event_id: 'evt-1',
        sequence_order: 1,
        audio_url: 'url-1',
        transcript: 'enc:Main transcript.',
        recording_type: 'initial_story',
        duration_seconds: 60,
        created_at: '2024-01-01T00:00:00Z',
      },
      {
        id: 'rec-2',
        event_id: 'evt-1',
        sequence_order: 2,
        audio_url: 'url-2',
        transcript: 'enc:First answer.',
        recording_type: 'follow_up',
        duration_seconds: 30,
        created_at: '2024-01-01T00:01:00Z',
      },
      {
        id: 'rec-3',
        event_id: 'evt-1',
        sequence_order: 3,
        audio_url: 'url-3',
        transcript: 'enc:Second answer.',
        recording_type: 'follow_up',
        duration_seconds: 30,
        created_at: '2024-01-01T00:02:00Z',
      },
    ]
    const questions = [
      {
        id: 'q-1',
        event_id: 'evt-1',
        question_text: 'enc:First question?',
        was_answered: true,
        audio_url: 'url-2',
        sequence_order: 1,
        created_at: '2024-01-01T00:01:00Z',
      },
      {
        id: 'q-2',
        event_id: 'evt-1',
        question_text: 'enc:Second question?',
        was_answered: true,
        audio_url: 'url-3',
        sequence_order: 2,
        created_at: '2024-01-01T00:02:00Z',
      },
    ]
    const eventFixture = {
      id: 'evt-1',
      title: 'My Story',
      summary: null,
      status: 'draft',
      recordings,
      follow_up_questions: questions,
    }
    mockGetEvent.mockResolvedValue(eventFixture)
    mockGetEventWithQuestions.mockResolvedValue(eventFixture)
    mockCompleteEvent.mockRejectedValueOnce(refusal())

    render(<SummaryScreen />)

    const ownWords = await screen.findByRole('button', {
      name: /end with my own words/i,
    })

    // Generation receives the full material: main transcript plus both answers.
    expect(mockCompleteEvent).toHaveBeenCalledWith(
      'evt-1',
      ['Main transcript.'],
      [
        { question: 'First question?', answer: 'First answer.' },
        { question: 'Second question?', answer: 'Second answer.' },
      ]
    )

    await user.click(ownWords)

    const expectedNarrative =
      'Main transcript.\n\n' +
      'Q: First question?\nA: First answer.\n\n' +
      'Q: Second question?\nA: Second answer.'

    await waitFor(
      () => {
        expect(mockAttachNarrative).toHaveBeenCalledWith('evt-1', {
          title: 'enc:My Story',
          summary: `enc:${expectedNarrative}`,
          time_anchor_date: '1948-01-01',
        })
      },
      { timeout: 2000 }
    )
    expect(mockAttachNarrative).toHaveBeenCalledTimes(1)
    expect(
      await screen.findByText(/storyteller's own words/i)
    ).toBeInTheDocument()
  })

  it('sends only the main initial-story transcripts to complete', async () => {
    const recordings = [
      {
        id: 'rec-1',
        event_id: 'evt-1',
        sequence_order: 1,
        audio_url: 'url-1',
        transcript: 'enc:Main transcript.',
        recording_type: 'initial_story',
        duration_seconds: 60,
        created_at: '2024-01-01T00:00:00Z',
      },
      {
        id: 'rec-2',
        event_id: 'evt-1',
        sequence_order: 2,
        audio_url: 'url-2',
        transcript: 'enc:First answer.',
        recording_type: 'follow_up',
        duration_seconds: 30,
        created_at: '2024-01-01T00:01:00Z',
      },
      {
        id: 'rec-3',
        event_id: 'evt-1',
        sequence_order: 3,
        audio_url: 'url-3',
        transcript: 'enc:Second answer.',
        recording_type: 'follow_up',
        duration_seconds: 30,
        created_at: '2024-01-01T00:02:00Z',
      },
    ]
    const questions = [
      {
        id: 'q-1',
        event_id: 'evt-1',
        question_text: 'enc:First question?',
        was_answered: true,
        audio_url: 'url-2',
        sequence_order: 1,
        created_at: '2024-01-01T00:01:00Z',
      },
      {
        id: 'q-2',
        event_id: 'evt-1',
        question_text: 'enc:Second question?',
        was_answered: true,
        audio_url: 'url-3',
        sequence_order: 2,
        created_at: '2024-01-01T00:02:00Z',
      },
    ]
    const eventFixture = {
      id: 'evt-1',
      title: 'My Story',
      summary: null,
      status: 'draft',
      recordings,
      follow_up_questions: questions,
    }
    mockGetEvent.mockResolvedValue(eventFixture)
    mockGetEventWithQuestions.mockResolvedValue(eventFixture)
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
        expect(mockCompleteEvent).toHaveBeenCalled()
      },
      { timeout: 2000 }
    )
    expect(mockCompleteEvent).toHaveBeenCalledWith(
      'evt-1',
      ['Main transcript.'],
      [
        { question: 'First question?', answer: 'First answer.' },
        { question: 'Second question?', answer: 'Second answer.' },
      ]
    )
  })

  it('uses the suggested title for own words when the story has no title', async () => {
    const user = userEvent.setup()
    const recordings = [
      {
        id: 'rec-1',
        event_id: 'evt-1',
        sequence_order: 1,
        audio_url: 'url-1',
        transcript: 'enc:Main transcript.',
        recording_type: 'initial_story',
        duration_seconds: 60,
        created_at: '2024-01-01T00:00:00Z',
      },
    ]
    const eventFixture = {
      id: 'evt-1',
      title: null,
      summary: null,
      status: 'draft',
      recordings,
      follow_up_questions: [],
    }
    mockGetEvent.mockResolvedValue(eventFixture)
    mockGetEventWithQuestions.mockResolvedValue(eventFixture)
    mockCompleteEvent.mockRejectedValueOnce(refusal())

    render(<SummaryScreen />)

    const ownWords = await screen.findByRole('button', {
      name: /end with my own words/i,
    })
    await user.click(ownWords)

    await waitFor(
      () => {
        expect(mockAttachNarrative).toHaveBeenCalledWith('evt-1', {
          title: 'enc:Childhood on the farm',
          summary: 'enc:Main transcript.',
          time_anchor_date: '1948-01-01',
        })
      },
      { timeout: 2000 }
    )
  })

  it('uses the suggested title for own words when the title is only the Draft placeholder', async () => {
    const user = userEvent.setup()
    const recordings = [
      {
        id: 'rec-1',
        event_id: 'evt-1',
        sequence_order: 1,
        audio_url: 'url-1',
        transcript: 'enc:Main transcript.',
        recording_type: 'initial_story',
        duration_seconds: 60,
        created_at: '2024-01-01T00:00:00Z',
      },
    ]
    const eventFixture = {
      id: 'evt-1',
      title: 'enc:Draft',
      summary: null,
      status: 'draft',
      recordings,
      follow_up_questions: [],
    }
    mockGetEvent.mockResolvedValue(eventFixture)
    mockGetEventWithQuestions.mockResolvedValue(eventFixture)
    mockCompleteEvent.mockRejectedValueOnce(refusal())

    render(<SummaryScreen />)

    const ownWords = await screen.findByRole('button', {
      name: /end with my own words/i,
    })
    await user.click(ownWords)

    await waitFor(
      () => {
        expect(mockAttachNarrative).toHaveBeenCalledWith('evt-1', {
          title: 'enc:Childhood on the farm',
          summary: 'enc:Main transcript.',
          time_anchor_date: '1948-01-01',
        })
      },
      { timeout: 2000 }
    )
  })

  it('keeps the Storyteller-defined title when generation succeeds', async () => {
    const eventFixture = {
      id: 'evt-1',
      title: 'enc:My Own Title',
      summary: null,
      status: 'draft',
      recordings: [],
      follow_up_questions: [],
    }
    mockGetEvent.mockResolvedValue(eventFixture)
    mockGetEventWithQuestions.mockResolvedValue(eventFixture)
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'Generated Title',
      summary: 'Narrative text',
      status: 'complete',
      time_anchor_date: null,
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(mockAttachNarrative).toHaveBeenCalledWith('evt-1', {
          title: 'enc:My Own Title',
          summary: 'enc:Narrative text',
          time_anchor_date: null,
        })
      },
      { timeout: 2000 }
    )
    expect(await screen.findByText('My Own Title')).toBeInTheDocument()
  })

  it('uses the generated title when the story has none', async () => {
    const eventFixture = {
      id: 'evt-1',
      title: null,
      summary: null,
      status: 'draft',
      recordings: [],
      follow_up_questions: [],
    }
    mockGetEvent.mockResolvedValue(eventFixture)
    mockGetEventWithQuestions.mockResolvedValue(eventFixture)
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'Generated Title',
      summary: 'Narrative text',
      status: 'complete',
      time_anchor_date: null,
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(mockAttachNarrative).toHaveBeenCalledWith('evt-1', {
          title: 'enc:Generated Title',
          summary: 'enc:Narrative text',
          time_anchor_date: null,
        })
      },
      { timeout: 2000 }
    )
  })

  it('uses the generated title when the story title is only the Draft placeholder', async () => {
    const eventFixture = {
      id: 'evt-1',
      title: 'enc:Draft',
      summary: null,
      status: 'draft',
      recordings: [],
      follow_up_questions: [],
    }
    mockGetEvent.mockResolvedValue(eventFixture)
    mockGetEventWithQuestions.mockResolvedValue(eventFixture)
    mockCompleteEvent.mockResolvedValueOnce({
      id: 'evt-1',
      title: 'Generated Title',
      summary: 'Narrative text',
      status: 'complete',
      time_anchor_date: null,
    })

    render(<SummaryScreen />)

    await waitFor(
      () => {
        expect(mockAttachNarrative).toHaveBeenCalledWith('evt-1', {
          title: 'enc:Generated Title',
          summary: 'enc:Narrative text',
          time_anchor_date: null,
        })
      },
      { timeout: 2000 }
    )
  })
})