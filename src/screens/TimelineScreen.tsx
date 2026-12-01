import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Timeline } from '../components/Timeline'
import { EventCard } from '../components/EventCard'
import { TopBar } from '../components/TopBar'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadingScreen } from '../components/LoadingScreen'
import { ErrorFallback } from '../components/ErrorFallback'
import { LanguageToggle } from '../components/LanguageToggle'
import {
  listEvents,
  getEvent,
  createEvent,
  deleteEvent,
  attachNarrative,
  generateMetaStory,
  EventData,
  NarrativeUngroundedDetail,
  NarrativeUngroundedError,
} from '../services/events'
import { markOwnWords } from '../lib/ownWords'
import { storeEvaluationScores } from '../services/evaluation'
import { useAuth } from '../context/AuthContext'
import { updatePreferredLanguage } from '../services/user'
import { signOut } from '../services/auth'
import { useEventSelection } from '../hooks/useEventSelection'
import { useEncryption } from '../hooks/useEncryption'
import { encrypt, decrypt } from '../lib/crypto'
import { extractErrorMessage } from '../lib/errors'

interface DecryptedSource {
  id: string
  title: string
  summary: string
  date: string
  timeAnchorLabel: string
  transcripts: string[]
}

function chronologicalKey(source: DecryptedSource): number {
  const parsed = Date.parse(source.date)
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed
}

function composeOwnWordsNarrative(sources: DecryptedSource[]): string {
  return [...sources]
    .sort((a, b) => chronologicalKey(a) - chronologicalKey(b))
    .map((source) => {
      const heading = source.timeAnchorLabel
        ? `## ${source.title}\n${source.timeAnchorLabel}`
        : `## ${source.title}`
      return `${heading}\n\n${source.summary}`.trim()
    })
    .join('\n\n')
}

export function TimelineScreen() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { profile, refreshProfile } = useAuth()
  const { key, isReady } = useEncryption()
  const [events, setEvents] = useState<EventData[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>('')
  const [generating, setGenerating] = useState(false)
  const [refusal, setRefusal] = useState<NarrativeUngroundedDetail | null>(null)
  const [refusalSources, setRefusalSources] = useState<DecryptedSource[]>([])
  const [refusalError, setRefusalError] = useState('')
  const [changingLanguage, setChangingLanguage] = useState(false)
  const [showLogoutDialog, setShowLogoutDialog] = useState(false)
  const [logoutLoading, setLogoutLoading] = useState(false)
  const {
    multiSelectMode,
    selectedIds,
    toggleSelection,
    clearSelection,
    enterSelectionMode,
  } = useEventSelection()

  const handleLanguageToggle = async (lang: string) => {
    if (changingLanguage || !profile) return
    setChangingLanguage(true)
    try {
      await updatePreferredLanguage(lang)
      await refreshProfile()
    } catch (err) {
      setError(extractErrorMessage(err, t('timeline.languageError')))
    } finally {
      setChangingLanguage(false)
    }
  }

  const handleLogout = () => {
    setShowLogoutDialog(true)
  }

  const handleConfirmLogout = async () => {
    setLogoutLoading(true)
    await signOut()
    navigate('/login')
  }

  const handleEventClick = (event: EventData) => {
    if (multiSelectMode) return
    navigate(`/event/${event.id}`)
  }

  const handleSelectToggle = (eventId: string) => {
    const target = events.find((event) => event.id === eventId)
    if (target?.status !== 'complete') return
    toggleSelection(eventId)
  }

  const handleCombineStories = async () => {
    if (selectedIds.size < 2 || generating || !key) return

    setGenerating(true)
    let decryptedSources: DecryptedSource[] = []
    let createdEventId: string | null = null
    try {
      // 1. Fetch and decrypt selected events
      const eventIds = Array.from(selectedIds)
      decryptedSources = await Promise.all(
        eventIds.map(async (id) => {
          const event = await getEvent(id)
          const decryptedTitle = event.title ? await decrypt(event.title, key) : null
          const decryptedSummary = event.summary ? await decrypt(event.summary, key) : null
          const decryptedTranscripts = await Promise.all(
            (event.recordings || [])
              .filter((r): r is typeof r & { transcript: string } => !!r.transcript)
              .map(async (r) => (r.transcript ? await decrypt(r.transcript, key) : ''))
          )
          return {
            id,
            title: decryptedTitle || t('common.untitledMemory'),
            summary: decryptedSummary || '',
            date: event.time_anchor_date || event.time_anchor || event.created_at?.slice(0, 10) || '',
            timeAnchorLabel: event.time_anchor || event.time_anchor_date || '',
            transcripts: decryptedTranscripts,
          }
        })
      )

      // 2. Generate meta-story with decrypted sources
      const { title, summary, _eval_scores } = await generateMetaStory(
        decryptedSources.map((source) => ({
          title: source.title,
          summary: source.summary,
          date: source.date,
          transcripts: source.transcripts,
        }))
      )

      // 3. Encrypt result
      const encryptedTitle = await encrypt(title, key)
      const encryptedSummary = await encrypt(summary, key)

      // 4. Create event with encrypted data
      const today = new Date().toISOString().split('T')[0]
      const newEvent = await createEvent({
        title: encryptedTitle,
        time_anchor_date: today,
      })
      createdEventId = newEvent.id

      // 5. Attach the encrypted Narrative and provenance exactly once.
      await attachNarrative(newEvent.id, {
        title: encryptedTitle,
        summary: encryptedSummary,
        source_event_ids: eventIds,
      })

      // 6. Store pre-computed evaluation scores (fire-and-forget)
      if (_eval_scores) {
        storeEvaluationScores(newEvent.id, 'meta_story', _eval_scores).catch(() => {
          // Silently ignore evaluation store errors
        })
      }

      // 7. Navigate to new event
      clearSelection()
      navigate(`/event/${newEvent.id}`)
    } catch (err) {
      let cleanupError = ''
      if (createdEventId) {
        try {
          await deleteEvent(createdEventId)
        } catch (deleteError) {
          cleanupError = extractErrorMessage(deleteError, t('timeline.combineError'))
        }
      }
      if (err instanceof NarrativeUngroundedError) {
        setRefusal(err.detail)
        setRefusalSources(decryptedSources)
        setRefusalError(cleanupError)
      } else {
        const message = extractErrorMessage(
          err,
          t('timeline.combineError') || 'Failed to generate meta-story'
        )
        alert(cleanupError ? `${message} ${cleanupError}` : message)
      }
    } finally {
      setGenerating(false)
    }
  }

  const handleCancelRefusal = () => {
    setRefusal(null)
    setRefusalSources([])
    setRefusalError('')
    clearSelection()
  }

  const handleEndWithOwnWords = async () => {
    if (!refusal || refusalSources.length < 2 || generating || !key) return

    setGenerating(true)
    let createdEventId: string | null = null
    try {
      const ordered = [...refusalSources].sort(
        (a, b) => chronologicalKey(a) - chronologicalKey(b)
      )
      const narrative = composeOwnWordsNarrative(ordered)
      const title = refusal.suggested_title.trim() || t('timeline.refused.fallbackTitle')
      const timeAnchor = refusal.suggested_time_anchor

      const encryptedTitle = await encrypt(title, key)
      const encryptedNarrative = await encrypt(narrative, key)

      const newEvent = await createEvent({
        title: encryptedTitle,
        ...(timeAnchor ? { time_anchor_date: timeAnchor } : {}),
      })
      createdEventId = newEvent.id

      await attachNarrative(newEvent.id, {
        title: encryptedTitle,
        summary: encryptedNarrative,
        time_anchor_date: timeAnchor,
        source_event_ids: ordered.map((source) => source.id),
      })

      markOwnWords(newEvent.id)
      setRefusal(null)
      setRefusalSources([])
      clearSelection()
      navigate(`/event/${newEvent.id}`)
    } catch (err) {
      let cleanupError = ''
      if (createdEventId) {
        try {
          await deleteEvent(createdEventId)
        } catch (deleteError) {
          cleanupError = extractErrorMessage(
            deleteError,
            t('timeline.refused.assemblyError')
          )
        }
      }
      const message = extractErrorMessage(err, t('timeline.refused.assemblyError'))
      setRefusalError(cleanupError ? `${message} ${cleanupError}` : message)
    } finally {
      setGenerating(false)
    }
  }

  const handleRetry = async () => {
    try {
      setLoading(true)
      setError('')
      const data = await listEvents()
      setEvents(data)
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to load events'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!isReady) return

    const loadEvents = async () => {
      try {
        setLoading(true)
        setError('')
        const data = await listEvents()

        // Decrypt titles and summaries if encryption key is available
        if (key) {
          const decryptedEvents = await Promise.all(
            data.map(async (event) => ({
              ...event,
              title: event.title ? await decrypt(event.title, key) : null,
              summary: event.summary ? await decrypt(event.summary, key) : null,
            }))
          )
          setEvents(decryptedEvents)
        } else {
          setEvents(data)
        }
      } catch (err) {
      setError(extractErrorMessage(err, t('timeline.loadError')))
      } finally {
        setLoading(false)
      }
    }
    loadEvents()
  }, [key, isReady, t])

  if (!isReady || loading) {
    return <LoadingScreen message={t('timeline.loadingMemories')} />
  }

  if (error) {
    return <ErrorFallback message={error} onRetry={handleRetry} />
  }

  const completedCount = events.filter(e => e.status === 'complete').length

  const currentLanguage = profile?.preferred_language || 'pl'

  return (
    <div className="min-h-screen bg-gray-50">
      <TopBar
        title=""
        secondary={
          multiSelectMode
            ? { label: t('common.done'), onClick: clearSelection }
            : { label: t('common.logout'), onClick: handleLogout }
        }
        primary={
          completedCount >= 2 && !multiSelectMode
            ? { label: t('common.select'), onClick: enterSelectionMode }
            : undefined
        }
        tertiaryLeft={
          !multiSelectMode && (
            <div className="flex items-center gap-2">
              <LanguageToggle onToggle={handleLanguageToggle} />
              {profile?.is_admin && (
                <button
                  onClick={() => navigate('/dashboard')}
                  className="px-3 py-2 text-base min-h-10 text-gray-600 hover:text-gray-800"
                  title={t('timeline.adminDashboard')}
                  aria-label={t('timeline.adminDashboard')}
                >
                  📊
                </button>
              )}
            </div>
          )
        }
      />

      <div className="max-w-2xl mx-auto p-4">
        {refusal && (
          <div
            className="bg-white rounded-xl shadow-sm p-6 mb-6"
            role="alert"
            aria-live="assertive"
          >
            <h2 className="text-2xl font-semibold text-gray-800 mb-4">
              {t('timeline.refused.heading')}
            </h2>
            <p className="text-lg text-gray-700 leading-relaxed mb-4">
              {t('timeline.refused.message')}
            </p>
            {refusalError && (
              <p className="text-red-600 text-lg mb-4" role="alert">
                {refusalError}
              </p>
            )}
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={handleEndWithOwnWords}
                disabled={generating}
                className="w-full py-4 min-h-12 bg-green-600 text-white text-lg rounded-xl font-medium hover:bg-green-700 disabled:opacity-50"
              >
                {generating
                  ? t('timeline.refused.assembling')
                  : t('timeline.refused.endWithOwnWords')}
              </button>
              <button
                type="button"
                onClick={handleCancelRefusal}
                disabled={generating}
                className="w-full py-4 min-h-12 bg-gray-200 text-gray-800 text-lg rounded-xl font-medium hover:bg-gray-300 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        )}

        {multiSelectMode && selectedIds.size >= 2 && (
          <button
            onClick={handleCombineStories}
            disabled={generating}
            className="w-full mb-4 py-4 min-h-14 bg-blue-600 hover:bg-blue-700 text-white text-lg rounded-lg font-medium disabled:opacity-50"
          >
            {generating ? t('timeline.combining') : t('timeline.combineButton', { count: selectedIds.size })}
          </button>
        )}

        {events.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-gray-600 mb-4">
              {t('timeline.emptyTitle')}
            </p>
            <button
              type="button"
              onClick={() => navigate('/record')}
              disabled={loading || generating}
              className="px-6 py-3 bg-blue-600 text-white rounded-lg font-medium disabled:opacity-50"
            >
              {t('timeline.recordFirst')}
            </button>
          </div>
        ) : (
          <Timeline>
            {events.map((event) => (
              <EventCard
                key={event.id}
                event={event}
                onClick={handleEventClick}
                multiSelectMode={multiSelectMode}
                selected={selectedIds.has(event.id)}
                onSelect={handleSelectToggle}
                language={currentLanguage}
              />
            ))}
          </Timeline>
        )}

        {events.length > 0 && (
          <button
            type="button"
            onClick={() => navigate('/record')}
            className="fixed bottom-6 right-6 w-16 h-16 bg-blue-600 rounded-full shadow-lg flex items-center justify-center hover:bg-blue-700 transition-colors"
            aria-label={t('timeline.addMemory')}
          >
            <svg
              className="w-8 h-8 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 4v16m8-8H4"
              />
            </svg>
          </button>
        )}

        <ConfirmDialog
          open={showLogoutDialog}
          onClose={() => setShowLogoutDialog(false)}
          onConfirm={handleConfirmLogout}
          title={t('timeline.logoutConfirmTitle')}
          message={t('timeline.logoutConfirmMessage')}
          confirmLabel={t('common.signOut')}
          cancelLabel={t('common.cancel')}
          destructive
          loading={logoutLoading}
        />
      </div>
    </div>
  )
}
