import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expectNoAxeViolations } from '../../test/axe'
import { GameUnreachableScreen } from './GameUnreachableScreen'

function setPhoneOnline(isOnline: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(isOnline)
}

describe('GameUnreachableScreen', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('says that the game server is off when the phone has a network, and tries again', async () => {
    setPhoneOnline(true)
    const onRetry = vi.fn()
    const { container } = render(<GameUnreachableScreen onRetry={onRetry} />)

    expect(screen.getByRole('heading', { name: 'Beltwork is offline' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('The game server is not answering.')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(onRetry).toHaveBeenCalledOnce()
    await expectNoAxeViolations(container)
  })

  it('says that the phone has no network, and follows the connection', () => {
    setPhoneOnline(false)
    render(<GameUnreachableScreen onRetry={vi.fn()} />)

    expect(screen.getByRole('heading', { name: 'No connection' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('not connected to the internet')

    setPhoneOnline(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    expect(screen.getByRole('heading', { name: 'Beltwork is offline' })).toBeInTheDocument()
  })
})
