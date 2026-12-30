import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { isAudioOn, setAudioOn } from '../../features/audio/audioSettings'
import { AudioSettings } from './AudioSettings'

afterEach(() => {
  vi.unstubAllEnvs()
  setAudioOn('vibration', true)
})

it('offers the switch of the vibration in the phone apps only', () => {
  const { unmount } = render(<AudioSettings />)
  expect(screen.queryByRole('switch', { name: 'Vibration' })).not.toBeInTheDocument()
  unmount()

  vi.stubEnv('VITE_NATIVE_APP', 'true')
  render(<AudioSettings />)
  fireEvent.click(screen.getByRole('switch', { name: 'Vibration' }))
  expect(isAudioOn('vibration')).toBe(false)
  expect(isAudioOn('effects')).toBe(true)
})
