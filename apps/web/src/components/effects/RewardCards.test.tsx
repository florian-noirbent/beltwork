import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onMoment } from '../../features/effects/gameMoments'
import { showRewardCard } from '../../features/effects/rewardCards'
import { PopupQueueContext } from '../popup/popupQueueContext'
import { RewardCards } from './RewardCards'

const withPopup = (popupId: string | null) => (
  <PopupQueueContext.Provider value={{ current: popupId, join: () => () => undefined }}>
    <RewardCards />
  </PopupQueueContext.Provider>
)
const show = (text: string) =>
  act(() =>
    showRewardCard({
      title: 'Goal reached',
      text,
      detail: null,
      progress: null,
      moment: 'goal.reached',
    }),
  )

describe('RewardCards', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('shows the cards one after the other', () => {
    render(withPopup(null))
    show('First')
    show('Second')
    expect(screen.getByRole('status')).toHaveTextContent('First')
    expect(screen.queryByText('Second')).not.toBeInTheDocument()

    act(() => vi.advanceTimersByTime(5_000))
    expect(screen.getByRole('status')).toHaveTextContent('Second')

    act(() => vi.advanceTimersByTime(5_000))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('waits for an open popup, with its moment', () => {
    const heard = vi.fn()
    const stop = onMoment(heard)
    const { rerender } = render(withPopup('gift'))
    show('First')
    act(() => vi.advanceTimersByTime(10_000))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(heard).not.toHaveBeenCalled()

    rerender(withPopup(null))
    expect(screen.getByRole('status')).toHaveTextContent('First')
    expect(heard).toHaveBeenCalledWith('goal.reached')
    stop()
  })

  it('forgets the cards when the player leaves the game', () => {
    const { unmount } = render(withPopup(null))
    show('First')
    unmount()

    render(withPopup(null))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })
})
