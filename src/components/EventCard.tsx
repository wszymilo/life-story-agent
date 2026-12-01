import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { EventData } from '../services/events'

interface EventCardProps {
  event: EventData
  onClick?: (event: EventData) => void
  multiSelectMode?: boolean
  selected?: boolean
  onSelect?: (eventId: string) => void
  language?: string
}

export function EventCard({ event, onClick, multiSelectMode, selected, onSelect, language = 'pl' }: EventCardProps) {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const isDraft = event.status === 'draft'

  const handleClick = () => {
    if (multiSelectMode) return
    if (onClick) {
      onClick(event)
    } else {
      navigate(`/event/${event.id}`)
    }
  }

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return t('common.unknownDate')
    try {
      const date = new Date(dateStr)
      const locale = language === 'en' ? 'en-GB' : `${language}-${language.toUpperCase()}`
      return date.toLocaleDateString(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    } catch {
      return dateStr
    }
  }

  const displayDate = event.time_anchor_date || event.time_anchor || event.created_at
  const summaryPreview = event.summary
    ? event.summary.slice(0, 100) + (event.summary.length > 100 ? '...' : '')
    : null

  const isComplete = event.status === 'complete'
  const showCheckbox = multiSelectMode && isComplete
  const cardInteractive = !multiSelectMode || showCheckbox

  const handleCheckboxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation()
    if (onSelect) {
      onSelect(event.id)
    }
  }

  return (
    <div
      className={`w-full text-left bg-white rounded-xl shadow-sm p-4 transition-shadow flex items-start gap-3 ${cardInteractive ? 'hover:shadow-md cursor-pointer' : 'opacity-60'}`}
      onClick={showCheckbox ? undefined : handleClick}
    >
      {showCheckbox && (
        <input
          type="checkbox"
          checked={selected || false}
          onChange={handleCheckboxChange}
          className="mt-1 w-5 h-5 text-blue-600 rounded"
          aria-label={`${t('common.select')}: ${event.title || t('common.untitled')}`}
        />
      )}
      <div className="flex-1">
        <div className="flex justify-between items-start mb-2">
          <h3 className="text-lg font-semibold text-gray-900 flex-1">
            {event.title || t('common.untitledMemory')}
          </h3>
          {isDraft && (
            <span className="text-base bg-yellow-100 text-yellow-800 px-4 py-2 rounded-full font-medium">
              {t('common.draft')}
            </span>
          )}
        </div>

      {(displayDate || event.place) && (
        <div className="flex flex-wrap gap-2 mb-2">
          {displayDate && (
            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 text-sm font-medium">
              {formatDate(displayDate)}
            </span>
          )}
          {event.place && (
            <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-green-50 text-green-700 text-sm font-medium">
              {event.place}
            </span>
          )}
        </div>
      )}

      {summaryPreview && (
        <p className="text-sm text-gray-700 line-clamp-2">{summaryPreview}</p>
      )}

      {isDraft && (
        <p className="text-sm text-blue-600 mt-2 font-medium">{t('common.continue')}</p>
      )}
      </div>
    </div>
  )
}
