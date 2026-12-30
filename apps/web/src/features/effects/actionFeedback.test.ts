import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recentActionPoint, rememberPresses, trackAction } from './actionFeedback'
import { openStage, type StageEffect } from './effectsStage'
import { onMoment, type GameMoment } from './gameMoments'

describe('trackAction', () => {
  const effects: StageEffect[] = []
  const moments: GameMoment[] = []
  let stop: Array<() => void> = []
  let button: HTMLButtonElement

  beforeEach(() => {
    button = document.createElement('button')
    document.body.append(button)
    effects.length = 0
    moments.length = 0
    stop = [
      rememberPresses(),
      openStage((effect) => effects.push(effect)),
      onMoment((moment) => moments.push(moment)),
    ]
  })
  afterEach(() => {
    stop.forEach((end) => end())
    button.remove()
  })

  it('marks the pressed control while the request runs, then plays the success on it', async () => {
    vi.useFakeTimers()
    let answer: (value: string) => void = () => undefined
    fireEvent.click(button)
    const tracked = trackAction(new Promise<string>((resolve) => (answer = resolve)))
    expect(button).toHaveAttribute('data-action', 'pending')

    answer('snapshot')

    await expect(tracked).resolves.toBe('snapshot')
    expect(button).toHaveAttribute('data-action', 'done')
    expect(effects.length).toBeGreaterThan(0)
    expect(moments).toEqual(['action.done'])
    vi.advanceTimersByTime(1_000)
    expect(button).not.toHaveAttribute('data-action')
  })

  it('passes a refusal on, and shows it on the control', async () => {
    fireEvent.click(button)
    const refusal = new Error('storage_full')

    await expect(trackAction(Promise.reject(refusal))).rejects.toBe(refusal)

    expect(button).toHaveAttribute('data-action', 'refused')
    expect(effects).toHaveLength(0)
    expect(moments).toEqual(['action.refused'])
  })

  it('plays nothing with reduced motion, and still announces the moment', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    fireEvent.click(button)

    await trackAction(Promise.resolve())

    expect(effects).toHaveLength(0)
    expect(moments).toEqual(['action.done'])
  })

  it('works for a request that no press started', async () => {
    await expect(trackAction(Promise.resolve(1))).resolves.toBe(1)
    expect(recentActionPoint()).toBeNull()
  })

  it('lets the gains of an action come from its button, for a moment', async () => {
    vi.useFakeTimers()
    fireEvent.click(button)
    expect(recentActionPoint()).toBeNull()

    await trackAction(Promise.resolve())
    expect(recentActionPoint()).not.toBeNull()

    vi.advanceTimersByTime(2_500)
    expect(recentActionPoint()).toBeNull()
  })

  it('does not take an old press for the one behind a request', async () => {
    vi.useFakeTimers()
    fireEvent.click(button)
    vi.advanceTimersByTime(6_000)

    await trackAction(Promise.resolve())

    expect(button).not.toHaveAttribute('data-action')
    expect(effects).toHaveLength(0)
  })

  it('passes the result on when what answers to the moment throws', async () => {
    const reportError = vi.fn()
    vi.stubGlobal('reportError', reportError)
    const failure = new Error('no sound')
    stop.push(
      onMoment(() => {
        throw failure
      }),
    )

    await expect(trackAction(Promise.resolve('snapshot'))).resolves.toBe('snapshot')

    expect(reportError).toHaveBeenCalledWith(failure)
  })
})
