import { useSyncExternalStore } from 'react'

/** What the player can mute, each on its own. */
export type AudioChannel = 'music' | 'effects'

/** This device keeps `off` under these keys. Both are on until the player mutes them. */
export const AUDIO_STORAGE_KEYS: Record<AudioChannel, string> = {
  music: 'beltwork.audio.music',
  effects: 'beltwork.audio.effects',
}

/** The choices that the browser refused to store. They last until the page is left. */
const unstored = new Map<AudioChannel, boolean>()
const listeners = new Set<() => void>()

export function isAudioOn(channel: AudioChannel): boolean {
  const choice = unstored.get(channel)
  if (choice !== undefined) {
    return choice
  }
  try {
    return localStorage.getItem(AUDIO_STORAGE_KEYS[channel]) !== 'off'
  } catch {
    return true
  }
}

export function setAudioOn(channel: AudioChannel, isOn: boolean): void {
  try {
    localStorage.setItem(AUDIO_STORAGE_KEYS[channel], isOn ? 'on' : 'off')
    unstored.delete(channel)
  } catch {
    unstored.set(channel, isOn)
  }
  listeners.forEach((listener) => listener())
}

/** Also called when another tab changes a setting. */
export function onAudioSettingsChange(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export function useIsAudioOn(channel: AudioChannel): boolean {
  return useSyncExternalStore(onAudioSettingsChange, () => isAudioOn(channel))
}
