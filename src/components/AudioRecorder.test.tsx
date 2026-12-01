import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AudioRecorder } from './AudioRecorder'

class RecordingMediaRecorder {
  static instances: RecordingMediaRecorder[] = []
  static isTypeSupported = vi.fn((type: string) => type === 'audio/webm')

  state = 'inactive'
  mimeType?: string
  ondataavailable: ((event: BlobEvent) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: Event) => void) | null = null

  constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
    this.mimeType = options?.mimeType
    RecordingMediaRecorder.instances.push(this)
  }

  start(): void {
    this.state = 'recording'
  }

  stop(): void {
    this.state = 'inactive'
  }
}

describe('AudioRecorder', () => {
  const getUserMedia = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    RecordingMediaRecorder.instances = []
    getUserMedia.mockResolvedValue({ getTracks: () => [] })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    })
    vi.stubGlobal('MediaRecorder', RecordingMediaRecorder)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders record button initially', () => {
    render(<AudioRecorder />)
    expect(screen.getByRole('button', { name: /Start recording/i })).toBeInTheDocument()
  })

  it('shows instruction text', () => {
    render(<AudioRecorder />)
    expect(screen.getByText(/Tap the red circle to start recording/)).toBeInTheDocument()
  })

  it('requests audio capture only', async () => {
    render(<AudioRecorder />)

    fireEvent.click(screen.getByRole('button', { name: /Start recording/i }))

    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
    const constraints = getUserMedia.mock.calls[0][0]
    expect(constraints).toEqual({ audio: true })
    expect(constraints).not.toHaveProperty('video')
  })

  it('prefers audio/webm for the recording', async () => {
    render(<AudioRecorder />)

    fireEvent.click(screen.getByRole('button', { name: /Start recording/i }))

    await waitFor(() => expect(RecordingMediaRecorder.instances).toHaveLength(1))
    expect(RecordingMediaRecorder.isTypeSupported).toHaveBeenCalledWith('audio/webm')
    expect(RecordingMediaRecorder.instances[0].mimeType).toBe('audio/webm')
  })
})
