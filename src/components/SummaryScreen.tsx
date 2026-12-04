import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  attachNarrative,
  completeEvent,
  getEvent,
  NarrativeUngroundedDetail,
  NarrativeUngroundedError,
  EventData,
  AudioRecording,
  QuestionAnswer,
} from '../services/events'
import { getEventWithQuestions } from '../services/interview'
import { generateTTS } from '../services/interview'
import { encrypt, decrypt } from '../lib/crypto'
import i18n from '../i18n'
import { markOwnWords } from '../lib/ownWords'
import { TopBar } from './TopBar'
import { LoadingScreen } from './LoadingScreen'
import { ErrorFallback } from './ErrorFallback'
import { extractErrorMessage } from '../lib/errors'
import { useAudioPlayer } from '../hooks/useAudioPlayer'
import { useEncryption } from '../hooks/useEncryption'

type SummaryState = 'loading' | 'ready' | 'playing' | 'error' | 'refused'

interface OwnWordsMaterial {
  transcripts: string[]
  questionsAndAnswers: QuestionAnswer[]
}

/** True only when the Storyteller wrote a real Title, not the Draft placeholder. */
function isStorytellerTitle(title: string, draftLabel: string): boolean {
  const trimmed = title.trim()
  return trimmed !== '' && trimmed !== draftLabel
}

/** Compose the Storyteller's own words: main Transcript, then Q&A in order. */
function assembleOwnWords(material: OwnWordsMaterial): string {
  const parts: string[] = []
  if (material.transcripts.length > 0) {
    parts.push(material.transcripts.join('\n\n'))
  }
  const questionLabel = i18n.t('summary.questionLabel')
  const answerLabel = i18n.t('summary.answerLabel')
  for (const pair of material.questionsAndAnswers) {
    parts.push(`${questionLabel} ${pair.question}\n${answerLabel} ${pair.answer}`)
  }
  return parts.join('\n\n')
}

export function SummaryScreen() {
  const { eventId } = useParams<{ eventId: string }>()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { key, isReady } = useEncryption()
  const [state, setState] = useState<SummaryState>('loading')
  const [event, setEvent] = useState<EventData | null>(null)
  const [baseEvent, setBaseEvent] = useState<EventData | null>(null)
  const [material, setMaterial] = useState<OwnWordsMaterial | null>(null)
  const [refusal, setRefusal] = useState<NarrativeUngroundedDetail | null>(null)
  const [isOwnWords, setIsOwnWords] = useState(false)
  const [attachingOwnWords, setAttachingOwnWords] = useState(false)
  const [error, setError] = useState<string>('')
  const loadInFlight = useRef(false)
  const { play, isPlaying } = useAudioPlayer()

  const loadEvent = useCallback(async () => {
    if (!eventId || !key || loadInFlight.current) return
    loadInFlight.current = true

    try {
      setState('loading')
      setError('')

      // Fetch event with recordings and questions
      const [eventData, eventWithQuestions] = await Promise.all([
        getEvent(eventId),
        getEventWithQuestions(eventId),
      ])

      // Decrypt transcripts from recordings
      const decryptedRecordings: AudioRecording[] = await Promise.all(
        (eventWithQuestions.recordings || []).map(async (r) => ({
          ...r,
          transcript: r.transcript ? await decrypt(r.transcript, key) : null,
        }))
      )

      // Build plaintext transcripts array
      const transcripts = decryptedRecordings
        .map(r => r.transcript)
        .filter((t): t is string => !!t)

      // Build Q&A from follow-up questions
      const questionsAndAnswers: QuestionAnswer[] = []
      for (const q of eventWithQuestions.follow_up_questions || []) {
        if (q.was_answered && q.audio_url) {
          const answerRecording = decryptedRecordings.find(r => r.audio_url === q.audio_url)
          if (answerRecording?.transcript) {
            const decryptedQuestion = q.question_text ? await decrypt(q.question_text, key) : ''
            questionsAndAnswers.push({
              question: decryptedQuestion,
              answer: answerRecording.transcript,
            })
          }
        }
      }

      const mainTranscripts = decryptedRecordings
        .filter((r) => r.recording_type === 'initial_story')
        .map((r) => r.transcript)
        .filter((text): text is string => !!text)

      setBaseEvent(eventData)
      setMaterial({
        transcripts: mainTranscripts.length > 0 ? mainTranscripts : transcripts,
        questionsAndAnswers,
      })

      // Call complete with plaintext
      let completedEvent
      try {
        completedEvent = await completeEvent(eventId, mainTranscripts, questionsAndAnswers)
      } catch (completionError) {
        if (completionError instanceof NarrativeUngroundedError) {
          setRefusal(completionError.detail)
          setState('refused')
          return
        }
        throw completionError
      }

      // A Storyteller-defined Title always wins over the generated one.
      const existingTitle = eventData.title ? await decrypt(eventData.title, key) : ''
      const title = isStorytellerTitle(existingTitle, t('common.draft'))
        ? existingTitle.trim()
        : completedEvent.title

      // Attach the encrypted Narrative exactly once; this marks the Story Complete.
      const encryptedTitle = await encrypt(title, key)
      const encryptedSummary = await encrypt(completedEvent.summary, key)
      await attachNarrative(eventId, {
        title: encryptedTitle,
        summary: encryptedSummary,
        time_anchor_date: completedEvent.time_anchor_date,
      })

      // Set decrypted event for display
      setEvent({
        ...eventData,
        title,
        summary: completedEvent.summary,
        status: 'complete',
        recordings: decryptedRecordings,
      })
      setState('ready')
    } catch (err) {
      setError(extractErrorMessage(err, t('summary.generateError')))
      setState('error')
    } finally {
      loadInFlight.current = false
    }
  }, [eventId, key, t])

  useEffect(() => {
    if (!eventId || event || !isReady || !key) return

    loadEvent()
  }, [eventId, event, isReady, key, loadEvent])

  const handlePlaySummary = async () => {
    if (!event?.summary) return

    try {
      setState('playing')
      const { audio_url } = await generateTTS(event.summary)
      await play(audio_url, {
        onEnded: () => {
          setState('ready')
        },
        onError: () => {
          setState('ready')
          setError(t('summary.playbackError'))
        },
      })
    } catch (err) {
      setState('ready')
      setError(extractErrorMessage(err, t('summary.generateError')))
    }
  }

  const handleConfirm = () => {
    navigate('/')
  }

  const handleLeaveAsDraft = () => {
    navigate('/')
  }

  const handleEndWithOwnWords = async () => {
    if (!eventId || !key || !material || !refusal || !baseEvent) return

    const existingTitle = baseEvent.title
      ? await decrypt(baseEvent.title, key)
      : ''
    const title = isStorytellerTitle(existingTitle, t('common.draft'))
      ? existingTitle.trim()
      : refusal.suggested_title.trim() || t('summary.ownWordsFallbackTitle')
    const narrative = assembleOwnWords(material)

    try {
      setAttachingOwnWords(true)
      setError('')
      const encryptedTitle = await encrypt(title, key)
      const encryptedNarrative = await encrypt(narrative, key)
      await attachNarrative(eventId, {
        title: encryptedTitle,
        summary: encryptedNarrative,
        time_anchor_date: refusal.suggested_time_anchor,
      })

      markOwnWords(eventId)
      setEvent({
        ...baseEvent,
        title,
        summary: narrative,
        status: 'complete',
      })
      setIsOwnWords(true)
      setRefusal(null)
      setState('ready')
    } catch (err) {
      setError(extractErrorMessage(err, t('summary.refused.assemblyError')))
      setState('refused')
    } finally {
      setAttachingOwnWords(false)
    }
  }

  if (state === 'loading') {
    return <LoadingScreen message={t('summary.loading')} />
  }

  if (state === 'error') {
    return <ErrorFallback message={error} onRetry={loadEvent} />
  }

  if (state === 'refused' && refusal) {
    return (
      <div className="min-h-screen bg-gray-50">
        <TopBar title={t('summary.refused.title')} />
        <div className="max-w-2xl mx-auto p-4">
          <div
            className="bg-white rounded-xl shadow-sm p-6 mb-6"
            role="alert"
            aria-live="assertive"
          >
            <h1 className="text-2xl font-semibold text-gray-800 mb-4">
              {t('summary.refused.heading')}
            </h1>
            <p className="text-lg text-gray-700 leading-relaxed">
              {t('summary.refused.message')}
            </p>
          </div>

          {error && (
            <p className="text-red-600 text-lg text-center mb-4" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={handleEndWithOwnWords}
              disabled={attachingOwnWords}
              className="w-full py-4 min-h-12 bg-green-600 text-white text-lg rounded-xl font-medium hover:bg-green-700 disabled:opacity-50"
            >
              {attachingOwnWords
                ? t('summary.refused.assembling')
                : t('summary.refused.endWithOwnWords')}
            </button>
            <button
              type="button"
              onClick={handleLeaveAsDraft}
              disabled={attachingOwnWords}
              className="w-full py-4 min-h-12 bg-gray-200 text-gray-800 text-lg rounded-xl font-medium hover:bg-gray-300 disabled:opacity-50"
            >
              {t('summary.refused.leaveAsDraft')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <TopBar title={event?.title || t('summary.yourStory')} />
      <div className="max-w-2xl mx-auto p-4">
        <div className="bg-white rounded-xl shadow-sm p-6 mb-6">
          <h2 className="text-lg font-semibold text-gray-700 mb-3">
            {t('summary.yourStory')}
          </h2>
          {isOwnWords && (
            <p className="text-lg font-medium text-green-700 mb-3">
              {t('summary.ownWordsBadge')}
            </p>
          )}
          <div className="prose prose-lg max-w-none">
            <p className="text-gray-700 text-lg leading-relaxed whitespace-pre-wrap">
              {event?.summary}
            </p>
          </div>
        </div>

        {error && (
          <p className="text-red-600 text-lg text-center mb-4">{error}</p>
        )}

        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={handlePlaySummary}
            disabled={isPlaying}
            className="w-full py-4 min-h-12 bg-blue-600 text-white text-lg rounded-xl font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {isPlaying ? (
              <span className="animate-pulse">{t('summary.playing')}</span>
            ) : (
              <span className="flex items-center gap-2">
                <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z" />
                </svg>
                {t('summary.listen')}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={handleConfirm}
            className="w-full py-4 min-h-12 bg-green-700 text-white text-lg rounded-xl font-medium hover:bg-green-800"
          >
            {t('summary.saveAndContinue')}
          </button>
        </div>
      </div>
    </div>
  )
}
