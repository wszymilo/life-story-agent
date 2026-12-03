import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecordingScreen } from './RecordingScreen'

vi.mock('./AudioRecorder', () => ({
  AudioRecorder: vi.fn(({ onRecordingComplete }) => (
    <div data-testid="audio-recorder">
      <button onClick={() => onRecordingComplete?.(new Blob(['test'], { type: 'audio/webm' }))}>
        Start Recording
      </button>
    </div>
  )),
}))

const mockCreateEvent = vi.fn()
const mockAddRecording = vi.fn()
const mockRetryTranscribe = vi.fn()
const mockUpdateRecordingTranscript = vi.fn()
const mockGetEvent = vi.fn()
const mockNavigate = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({}),
}))

vi.mock('../services/events', () => ({
  createEvent: (...args: unknown[]) => mockCreateEvent(...args),
  addRecording: (...args: unknown[]) => mockAddRecording(...args),
  retryTranscribe: (...args: unknown[]) => mockRetryTranscribe(...args),
  updateRecordingTranscript: (...args: unknown[]) => mockUpdateRecordingTranscript(...args),
  getEvent: (...args: unknown[]) => mockGetEvent(...args),
}))

vi.mock('../hooks/useEncryption', () => ({
  useEncryption: vi.fn(() => ({ key: 'mock-key' as unknown as CryptoKey, isReady: true, isGenerating: false, error: null })),
}))

vi.mock('../lib/crypto', () => ({
  encrypt: vi.fn(async (text: string) => `enc:${text}`),
  decrypt: vi.fn(async (text: string) => text.replace(/^enc:/, '')),
}))

describe('RecordingScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders recording screen', () => {
    render(<RecordingScreen />)

    expect(screen.getByText('Tell Your Story')).toBeInTheDocument()
    expect(screen.getByText('Press the button below and share your life story')).toBeInTheDocument()
  })

  it('renders AudioRecorder component', () => {
    render(<RecordingScreen />)

    expect(screen.getByTestId('audio-recorder')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start recording/i })).toBeInTheDocument()
  })

  it('encrypts the retried plaintext and stores ciphertext', async () => {
    const user = userEvent.setup()
    mockCreateEvent.mockResolvedValue({ id: 'evt-1' })
    mockAddRecording.mockRejectedValue({
      message: 'Transcription failed but audio saved',
      audioUrl: 'https://example.com/audio.webm',
      recordingId: 'rec-1',
    })
    mockRetryTranscribe.mockResolvedValue({
      recording_id: 'rec-1',
      event_id: 'evt-1',
      transcript: 'Moje prawdziwe wspomnienia',
    })
    mockUpdateRecordingTranscript.mockResolvedValue({})

    render(<RecordingScreen />)

    await user.click(screen.getByRole('button', { name: /start recording/i }))
    const retryButton = await screen.findByRole('button', { name: /retry transcription/i })
    await user.click(retryButton)

    await waitFor(() => {
      expect(mockUpdateRecordingTranscript).toHaveBeenCalledWith(
        'rec-1',
        'enc:Moje prawdziwe wspomnienia'
      )
    })
    expect(mockUpdateRecordingTranscript).not.toHaveBeenCalledWith(
      'rec-1',
      'Moje prawdziwe wspomnienia'
    )
  })
})