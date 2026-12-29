import { apiRoutes, type ChatReportView } from '@beltwork/contracts'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError } from '../api/errors'
import { decideOnChatReport, fetchChatReport } from '../features/chat/api'
import { expectNoAxeViolations } from '../test/axe'
import { renderOnSite } from '../test/fixtures/siteHarness'
import { ChatReportPage } from './ChatReportPage'

vi.mock('../features/chat/api', () => ({ decideOnChatReport: vi.fn(), fetchChatReport: vi.fn() }))

const report: ChatReportView = {
  message: {
    id: 7,
    author_name: 'Rude Miner',
    body: 'something rude',
    sent_at: '2026-03-11T18:00:00.000Z',
    is_removed: false,
  },
  reasons: ['abuse', 'spam', 'abuse'],
  is_author_deleted: false,
  suspension: null,
}

const removed = { ...report, message: { ...report.message, is_removed: true } }

const renderPage = (path = '/chat-report#token=secret-token') =>
  renderOnSite(<ChatReportPage />, { path })

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

describe('ChatReportPage', () => {
  beforeEach(() => {
    vi.mocked(fetchChatReport).mockReset().mockResolvedValue(report)
    vi.mocked(decideOnChatReport).mockReset().mockResolvedValue(removed)
  })

  it('shows the message and the reasons, and takes the token out of the address', async () => {
    const { address, page } = renderPage()
    expect(await screen.findByText('something rude')).toBeVisible()
    expect(screen.getByText('Reported as: Insult, hate or threat (2); Spam or scam')).toBeVisible()
    expect(address()).toBe('/chat-report')
    expect(fetchChatReport).toHaveBeenCalledExactlyOnceWith('secret-token')
    expect(decideOnChatReport).not.toHaveBeenCalled()
    await expectNoAxeViolations(page)
  })

  it('stops the author from chatting, and lets them chat again', async () => {
    renderPage()
    await screen.findByText('something rude')
    vi.mocked(decideOnChatReport).mockResolvedValue({ ...removed, suspension: { until: null } })
    press('For good')
    expect(await screen.findByText('They cannot chat any more.')).toBeVisible()
    expect(decideOnChatReport).toHaveBeenLastCalledWith('secret-token', {
      action: 'suspend',
      days: null,
    })
    expect(screen.getByText('The reported message is no longer in the chat.')).toBeVisible()

    vi.mocked(decideOnChatReport).mockResolvedValue(removed)
    press('Let them chat again')
    expect(await screen.findByText(/^They can chat/)).toBeVisible()
  })

  it('removes the message at once, and all of them only once confirmed', async () => {
    renderPage()
    await screen.findByText('something rude')
    press('Remove all messages of Rude Miner')
    expect(decideOnChatReport).not.toHaveBeenCalled()
    press('Keep them')
    press('Remove all messages of Rude Miner')
    press('Remove them all for good')
    await waitFor(() =>
      expect(decideOnChatReport).toHaveBeenLastCalledWith('secret-token', {
        action: 'remove_all_messages',
      }),
    )
    expect(await screen.findByText('The reported message is no longer in the chat.')).toBeVisible()
  })

  it('offers no suspension of a deleted author', async () => {
    vi.mocked(fetchChatReport).mockResolvedValue({ ...report, is_author_deleted: true })
    renderPage()
    expect(await screen.findByText(/no longer exists/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'For good' })).not.toBeInTheDocument()
  })

  it('says when the link does not work, and when a decision fails', async () => {
    const { unmount } = renderPage('/chat-report')
    expect(screen.getByRole('alert')).toHaveTextContent('This link does not work')
    unmount()

    vi.mocked(decideOnChatReport).mockRejectedValueOnce(new Error('offline'))
    renderPage()
    await screen.findByText('something rude')
    press('Remove this message')
    expect(await screen.findByRole('alert')).toHaveTextContent('That did not work')

    const { viewReport } = apiRoutes.chatModeration
    vi.mocked(decideOnChatReport).mockRejectedValueOnce(
      new ApiRequestError(viewReport, 404, 'chat_report_not_found'),
    )
    press('Remove this message')
    expect(await screen.findByText(/This link does not work/)).toBeVisible()
  })

  it('loads again after a failure', async () => {
    vi.mocked(fetchChatReport).mockRejectedValueOnce(new Error('offline'))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('something rude')).toBeVisible()
  })
})
