import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { EventCard } from './EventCard'
import { EventData } from '../services/events'

const mockNavigate = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

function makeEvent(overrides: Partial<EventData> = {}): EventData {
  return {
    id: 'evt-1',
    user_id: 'user-1',
    title: 'A Story',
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

describe('EventCard multi-select', () => {
  it('offers a checkbox for a Complete Story', () => {
    const onSelect = vi.fn()
    render(
      <EventCard event={makeEvent()} multiSelectMode onSelect={onSelect} />
    )

    fireEvent.click(screen.getByRole('checkbox'))

    expect(onSelect).toHaveBeenCalledWith('evt-1')
  })

  it('does not offer selection for a Draft Story', () => {
    const onSelect = vi.fn()
    render(
      <EventCard
        event={makeEvent({ status: 'draft' })}
        multiSelectMode
        onSelect={onSelect}
      />
    )

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('A Story'))
    expect(onSelect).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
  })
})
