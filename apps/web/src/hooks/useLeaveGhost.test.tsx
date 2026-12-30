import { act, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLeaveGhost } from './useLeaveGhost'

function Leaving() {
  const ref = useLeaveGhost<HTMLDivElement>({
    zIndex: 7,
    leave: (ghost) => ghost.animate({ opacity: [1, 0] }, 100),
  })
  return (
    <div ref={ref} id="leaving" role="dialog">
      Goodbye
    </div>
  )
}

describe('useLeaveGhost', () => {
  let finish: () => void = () => undefined

  beforeEach(() => {
    // jsdom has no animations.
    Element.prototype.animate = vi.fn(
      () => ({ finished: new Promise<void>((resolve) => (finish = resolve)) }) as never,
    )
  })
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'animate')
    document.querySelectorAll('[data-ghost]').forEach((ghost) => ghost.remove())
  })

  it('shows a copy that nothing can reach until the exit ends', async () => {
    const { rerender } = render(<Leaving />, { wrapper: StrictMode })
    await act(async () => undefined)
    // Strict mode ran the cleanup of an element that stays.
    expect(document.querySelector('[data-ghost]')).toBeNull()

    rerender(<></>)
    await act(async () => undefined)

    const ghost = document.querySelector<HTMLElement>('[data-ghost]')
    expect(ghost).toHaveTextContent('Goodbye')
    expect(ghost).toHaveAttribute('aria-hidden', 'true')
    expect(ghost).not.toHaveAttribute('id')
    expect(ghost).toHaveStyle({ zIndex: '7', pointerEvents: 'none' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await act(async () => finish())
    expect(document.querySelector('[data-ghost]')).toBeNull()
  })

  it('shows none with reduced motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const { rerender } = render(<Leaving />)
    rerender(<></>)
    await act(async () => undefined)
    expect(document.querySelector('[data-ghost]')).toBeNull()
  })
})
