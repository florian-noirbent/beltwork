import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setAudioOn } from '../features/audio/audioSettings'
import { announceMoment } from '../features/effects/gameMoments'
import { startVibrations } from './vibrations'

const haptics = vi.hoisted(() => ({
  impact: vi.fn<(options: { style: string }) => Promise<void>>(async () => undefined),
  notification: vi.fn<(options: { type: string }) => Promise<void>>(async () => undefined),
}))
vi.mock('@capacitor/haptics', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Haptics: haptics,
}))

let stop: () => void
let nowMs = 0

beforeEach(() => {
  vi.clearAllMocks()
  nowMs = 0
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs)
  stop = startVibrations()
})
afterEach(() => {
  stop()
  setAudioOn('vibration', true)
})

const played = () => [
  ...haptics.impact.mock.calls.map(([{ style }]) => style),
  ...haptics.notification.mock.calls.map(([{ type }]) => type),
]

it('vibrates by the strength of the moment, and not for what repeats by itself', () => {
  announceMoment('factory.cycle')
  expect(played()).toEqual([])
  announceMoment('rig.launched')
  nowMs += 1_000
  announceMoment('build.finished')
  nowMs += 1_000
  announceMoment('tier.reached')
  nowMs += 1_000
  announceMoment('action.refused')
  expect(played()).toEqual(['LIGHT', 'MEDIUM', 'SUCCESS', 'ERROR'])
})

it('plays one vibration for moments of the same instant, unless a stronger one follows', () => {
  announceMoment('action.done')
  announceMoment('scan.done')
  expect(played()).toEqual(['LIGHT'])
  announceMoment('vip.started')
  announceMoment('goal.reached')
  expect(played()).toEqual(['LIGHT', 'SUCCESS'])
})

it('stays still when it is switched off, while the app is hidden and after it stopped', () => {
  setAudioOn('vibration', false)
  announceMoment('goal.reached')
  setAudioOn('vibration', true)
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  announceMoment('goal.reached')
  visibility.mockReturnValue('visible')
  stop()
  announceMoment('goal.reached')
  expect(played()).toEqual([])
})

it('leaves out a vibration that fails', async () => {
  haptics.impact.mockRejectedValueOnce(new Error('unavailable'))
  announceMoment('goal.reached')
  await Promise.resolve()
  expect(haptics.impact).toHaveBeenCalledOnce()
})
