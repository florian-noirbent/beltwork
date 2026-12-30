import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioSettings } from '../../components/account/AudioSettings'
import { announceMoment } from '../effects/gameMoments'
import { useGameAudio } from './useGameAudio'

type FakeSource = {
  buffer: { url: string } | null
  loop: boolean
  loopStart: number
  loopEnd: number
  onended: (() => void) | null
  connect: (node: unknown) => unknown
  start: () => void
  stop: () => void
}

/** What started and did not stop, by file name. */
let playing: FakeSource[]
let started: string[]
let contexts: FakeAudioContext[]

const fileOf = (source: FakeSource) => source.buffer?.url.split('/').at(-1)?.split('?')[0]

class FakeAudioContext {
  state = 'suspended'
  currentTime = 0
  destination = {}
  constructor() {
    contexts.push(this)
  }
  resume = () => {
    this.state = 'running'
    return Promise.resolve()
  }
  suspend = () => {
    this.state = 'suspended'
    return Promise.resolve()
  }
  close = () => {
    this.state = 'closed'
    playing = []
    return Promise.resolve()
  }
  decodeAudioData = (data: unknown) => Promise.resolve(data)
  createGain = () => ({
    gain: { value: 1, setTargetAtTime: () => undefined },
    connect: (node: unknown) => node,
  })
  createBufferSource = () => {
    const source: FakeSource = {
      buffer: null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      onended: null,
      connect: (node) => node,
      start: () => {
        playing.push(source)
        started.push(fileOf(source) ?? '')
      },
      stop: () => {
        playing = playing.filter((other) => other !== source)
        source.onended?.()
      },
    }
    return source
  }
}

function Game() {
  useGameAudio()
  return (
    <>
      <AudioSettings />
      <button type="button">Build</button>
      <p>Some text</p>
    </>
  )
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))
const press = async (element: Element) => {
  fireEvent.click(element)
  await settle()
}
const isMusicPlaying = () => playing.some((source) => fileOf(source) === 'music.mp3')
const music = () => screen.getByRole('switch', { name: 'Music' })
const effects = () => screen.getByRole('switch', { name: 'Sound effects' })

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  fireEvent(document, new Event('visibilitychange'))
}

describe('useGameAudio', () => {
  beforeEach(() => {
    localStorage.clear()
    playing = []
    started = []
    contexts = []
    vi.stubGlobal('AudioContext', FakeAudioContext)
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = (data: unknown) => Promise.resolve(data)
      },
    )
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve({ url }) }),
      ),
    )
  })

  it('downloads and plays nothing before the first gesture, then loops the music', async () => {
    render(<Game />)
    act(() => announceMoment('goal.reached'))
    await settle()
    expect(contexts).toHaveLength(0)
    expect(fetch).not.toHaveBeenCalled()

    await press(screen.getByText('Some text'))
    expect(started).toEqual(['music.mp3'])
    expect(playing[0]).toMatchObject({ loop: true, loopStart: 0.25, loopEnd: 153.85 })
  })

  it('plays the sound of a moment, and a click for a press on a button only', async () => {
    render(<Game />)
    await press(screen.getByText('Some text'))
    act(() => announceMoment('rig.launched'))
    await settle()
    await press(screen.getByRole('button', { name: 'Build' }))
    expect(started).toEqual(['music.mp3', 'launch.mp3', 'click.mp3'])
  })

  it('plays moments of one kind at the same time once', async () => {
    render(<Game />)
    await press(screen.getByText('Some text'))
    act(() => {
      announceMoment('rig.returned')
      announceMoment('rig.returned')
    })
    await settle()
    expect(started.filter((file) => file === 'dock.mp3')).toHaveLength(1)
  })

  it('mutes the music and keeps the sound effects', async () => {
    render(<Game />)
    await press(screen.getByText('Some text'))
    await press(music())
    expect(music()).not.toBeChecked()
    expect(isMusicPlaying()).toBe(false)

    act(() => announceMoment('scan.done'))
    await settle()
    expect(started).toContain('scan.mp3')

    await press(music())
    expect(isMusicPlaying()).toBe(true)
  })

  it('mutes the sound effects and keeps the music', async () => {
    render(<Game />)
    await press(screen.getByText('Some text'))
    await press(effects())
    started = []
    act(() => announceMoment('scan.done'))
    await press(screen.getByRole('button', { name: 'Build' }))
    expect(started).toEqual([])
    expect(isMusicPlaying()).toBe(true)
  })

  it('remembers both choices, and then never downloads anything', async () => {
    const first = render(<Game />)
    await press(music())
    await press(effects())
    first.unmount()
    vi.mocked(fetch).mockClear()

    render(<Game />)
    expect(music()).not.toBeChecked()
    expect(effects()).not.toBeChecked()
    await press(screen.getByRole('button', { name: 'Build' }))
    expect(fetch).not.toHaveBeenCalled()

    await press(music())
    expect(isMusicPlaying()).toBe(true)
  })

  it('starts at once when a press opened the game', async () => {
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } })
    render(<Game />)
    await settle()
    expect(isMusicPlaying()).toBe(true)
  })

  it('still mutes in a browser that refuses to store the choice', async () => {
    render(<Game />)
    await press(screen.getByText('Some text'))
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await press(music())
    expect(music()).not.toBeChecked()
    expect(isMusicPlaying()).toBe(false)
    setItem.mockRestore()
    await press(music())
  })

  it('is silent while the page is hidden, and goes on when it is back', async () => {
    render(<Game />)
    await press(screen.getByText('Some text'))
    setVisibility('hidden')
    expect(contexts[0].state).toBe('suspended')
    act(() => announceMoment('scan.done'))
    await settle()
    setVisibility('visible')
    expect(contexts[0].state).toBe('running')
    expect(started).toEqual(['music.mp3'])
  })

  it('stops when the player leaves the game', async () => {
    const { unmount } = render(<Game />)
    await press(screen.getByText('Some text'))
    unmount()
    expect(contexts[0].state).toBe('closed')
    fireEvent.click(document.body)
    expect(contexts).toHaveLength(1)
  })

  it('leaves the game alone when a file cannot be downloaded', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('offline'))
    render(<Game />)
    await press(screen.getByRole('button', { name: 'Build' }))
    act(() => announceMoment('scan.done'))
    await settle()
    expect(started).toEqual([])

    vi.mocked(fetch).mockImplementation((url) =>
      Promise.resolve({
        ok: true,
        arrayBuffer: () => Promise.resolve({ url }),
      } as unknown as Response),
    )
    fireEvent(window, new Event('online'))
    await settle()
    expect(isMusicPlaying()).toBe(true)
  })
})
