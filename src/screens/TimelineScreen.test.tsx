import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { TimelineScreen } from './TimelineScreen'
import {
  EventData,
  NarrativeUngroundedDetail,
  NarrativeUngroundedError,
} from '../services/events'

const mockListEvents = vi.fn()
const mockGetEvent = vi.fn()
const mockCreateEvent = vi.fn()
const mockAttachNarrative = vi.fn()
const mockGenerateMetaStory = vi.fn()
const mockDeleteEvent = vi.fn()
const mockNavigate = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('../services/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/events')>()
  return {
    ...actual,
    listEvents: (...args: unknown[]) => mockListEvents(...args),
    getEvent: (...args: unknown[]) => mockGetEvent(...args),
    createEvent: (...args: unknown[]) => mockCreateEvent(...args),
    attachNarrative: (...args: unknown[]) => mockAttachNarrative(...args),
    generateMetaStory: (...args: unknown[]) => mockGenerateMetaStory(...args),
    deleteEvent: (...args: unknown[]) => mockDeleteEvent(...args),
  }
})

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

function refusal(
  overrides: Partial<NarrativeUngroundedDetail> = {}
): NarrativeUngroundedError {
  const detail: NarrativeUngroundedDetail = {
    code: 'narrative_ungrounded',
    attempts: 3,
    retries: 2,
    material: { sources: 2 },
    reason: 'grounding_failed',
    suggested_title: 'Alpha and Beta',
    suggested_time_anchor: '1948-01-01',
    ...overrides,
  }
  return new NarrativeUngroundedError(detail)
}

async function selectAndCombine(): Promise<void> {
  await screen.findByText('Beta')
  fireEvent.click(screen.getByRole('button', { name: 'Select' }))
  fireEvent.click(screen.getByLabelText('Select: Beta'))
  fireEvent.click(screen.getByLabelText('Select: Alpha'))
  fireEvent.click(screen.getByRole('button', { name: 'Combine 2 Stories' }))
}

const alpha = makeEvent({
  id: 'evt-alpha',
  title: 'enc:Alpha',
  time_anchor: '1948',
  time_anchor_date: '1948-01-01',
  summary: 'enc:Alpha narrative.',
})
const beta = makeEvent({
  id: 'evt-beta',
  title: 'enc:Beta',
  time_anchor: '1965',
  time_anchor_date: '1965-01-01',
  summary: 'enc:Beta narrative.',
})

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

describe('TimelineScreen refused Meta-story', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockListEvents.mockResolvedValue([beta, alpha])
    mockGetEvent.mockImplementation((id: string) =>
      Promise.resolve(id === 'evt-alpha' ? alpha : beta)
    )
  })

  it('offers Cancel and End with own words without creating a Story', async () => {
    mockGenerateMetaStory.mockRejectedValueOnce(refusal())

    render(<TimelineScreen />)
    await selectAndCombine()

    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    const ownWords = screen.getByRole('button', {
      name: /end with my own words/i,
    })

    expect(cancel).toBeInTheDocument()
    expect(ownWords).toBeInTheDocument()
    expect(mockCreateEvent).not.toHaveBeenCalled()
    expect(mockAttachNarrative).not.toHaveBeenCalled()

    fireEvent.click(cancel)

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    })
    expect(mockCreateEvent).not.toHaveBeenCalled()
    expect(mockAttachNarrative).not.toHaveBeenCalled()
  })

  it('composes ordered sources and attaches provenance', async () => {
    mockGenerateMetaStory.mockRejectedValueOnce(refusal())
    mockCreateEvent.mockResolvedValueOnce(makeEvent({ id: 'new-story' }))
    mockAttachNarrative.mockResolvedValueOnce(makeEvent({ id: 'new-story' }))

    render(<TimelineScreen />)
    await selectAndCombine()

    fireEvent.click(
      await screen.findByRole('button', { name: /end with my own words/i })
    )

    const expectedNarrative =
      '## Alpha\n1948\n\nAlpha narrative.\n\n' +
      '## Beta\n1965\n\nBeta narrative.'

    await waitFor(() => {
      expect(mockAttachNarrative).toHaveBeenCalledWith('new-story', {
        title: 'enc:Alpha and Beta',
        summary: `enc:${expectedNarrative}`,
        time_anchor_date: '1948-01-01',
        source_event_ids: ['evt-alpha', 'evt-beta'],
      })
    })
    expect(mockCreateEvent).toHaveBeenCalledTimes(1)
  })

  it('deletes the transient Draft when the attach fails', async () => {
    mockGenerateMetaStory.mockRejectedValueOnce(refusal())
    mockCreateEvent.mockResolvedValueOnce(makeEvent({ id: 'new-story' }))
    mockAttachNarrative.mockRejectedValueOnce(new Error('attach failed'))
    mockDeleteEvent.mockResolvedValue(undefined)

    render(<TimelineScreen />)
    await selectAndCombine()

    fireEvent.click(
      await screen.findByRole('button', { name: /end with my own words/i })
    )

    await waitFor(() => {
      expect(mockDeleteEvent).toHaveBeenCalledWith('new-story')
    })
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('uses an unknown Time Anchor when the refusal has no suggested date', async () => {
    mockGenerateMetaStory.mockRejectedValueOnce(
      refusal({ suggested_time_anchor: null })
    )
    mockCreateEvent.mockResolvedValueOnce(makeEvent({ id: 'new-story' }))
    mockAttachNarrative.mockResolvedValueOnce(makeEvent({ id: 'new-story' }))

    render(<TimelineScreen />)
    await selectAndCombine()

    fireEvent.click(
      await screen.findByRole('button', { name: /end with my own words/i })
    )

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalled()
    })
    expect(mockCreateEvent).toHaveBeenCalledWith({ title: 'enc:Alpha and Beta' })
    expect(mockAttachNarrative).toHaveBeenCalledWith(
      'new-story',
      expect.objectContaining({ time_anchor_date: null })
    )
  })

  it('deletes the transient Draft when a generated Meta-story attach fails', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    mockGenerateMetaStory.mockResolvedValueOnce({
      title: 'Combined',
      summary: 'Combined narrative.',
    })
    mockCreateEvent.mockResolvedValueOnce(makeEvent({ id: 'new-story' }))
    mockAttachNarrative.mockRejectedValueOnce(new Error('attach failed'))
    mockDeleteEvent.mockResolvedValue(undefined)

    render(<TimelineScreen />)
    await selectAndCombine()

    await waitFor(() => {
      expect(mockDeleteEvent).toHaveBeenCalledWith('new-story')
    })
    expect(mockNavigate).not.toHaveBeenCalled()
    alertSpy.mockRestore()
  })
})
