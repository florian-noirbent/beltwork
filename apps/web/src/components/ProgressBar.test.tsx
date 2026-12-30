import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ProgressBar } from './ProgressBar'

const bar = (progress: number) => (
  <ProgressBar progress={progress} colorClassName="bg-sky-400" label="Trip" isRunning />
)
const fill = () => screen.getByRole('progressbar', { name: 'Trip' }).firstElementChild

describe('ProgressBar', () => {
  it('flashes when it fills up', () => {
    const { rerender } = render(bar(0.4))
    expect(fill()).toHaveClass('bw-bar-running')

    rerender(bar(1))

    expect(fill()).toHaveClass('bw-bar-full')
    expect(fill()).not.toHaveClass('bw-bar-running')
  })

  it('stays calm when it is full from the start', () => {
    render(bar(1))

    expect(fill()).not.toHaveClass('bw-bar-full')
    expect(fill()).not.toHaveClass('bw-bar-running')
  })
})
