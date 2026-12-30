import { useSyncExternalStore } from 'react'

/** What the player can mute, each on its own. */
export type AudioChannel = 'music' | 'effects'

/** This device keeps `off` under these keys. Both are on until the player mutes them. */
export const AUDIO_STORAGE_KEYS: Record<AudioChannel, string> = {
  music: 'beltwork.audio.music',
  effects: 'beltwork.audio.effects',
}

/** The choices made since the page loaded, for a browser that blocks its storage. */
const chosen = new Map<AudioChannel, boolean>()
const listeners = new Set<() => void>()

export function isAudioOn(channel: AudioChannel): boolean {
  try {
    return localStorage.getItem(AUDIO_STORAGE_KEYS[channel]) !== 'off'
  } catch {
    return chosen.get(channel) ?? true
  }
}

export function setAudioOn(channel: AudioChannel, isOn: boolean): void {
  chosen.set(channel, isOn)
  try {
    localStorage.setItem(AUDIO_STORAGE_KEYS[channel], isOn ? 'on' : 'off')
  } catch {
    // The choice then lasts until the page is left.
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
