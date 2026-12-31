import { isAudioOn, onAudioSettingsChange } from './audioSettings'
import type { GameSound, SoundFile } from './gameSounds'
import { MUSIC_URL, soundUrl } from './soundUrls'

/** In seconds. `files/README.md` says how the file is made for it. */
const MUSIC_LOOP = { start: 0.25, end: 180.25 }
/** The track holds nothing above 4 kHz, and its samples would take twice the memory at 48 kHz. */
const MUSIC_SAMPLE_RATE = 24_000
const MUSIC_VOLUME = 0.044
const MUSIC_FADE_IN_SECONDS = 4
const MUSIC_FADE_OUT_SECONDS = 0.6

/** Several moments of one kind at once, such as three rigs that come home, sound as one. */
const SAME_SOUND_GAP_MS = 120
/** A sound that is still downloading after this would no longer match what it belongs to. */
const LATEST_START_MS = 400

/** What a browser counts as the player asking for something, before which it plays no sound. */
const GESTURES = ['pointerup', 'click', 'keydown'] as const

type PlayingMusic = { source: AudioBufferSourceNode; gain: GainNode }

export type GameAudio = {
  play: (sound: GameSound) => void
  /** Stops everything and gives the memory back. */
  stop: () => void
}

/**
 * Plays the music and the sounds from the first gesture of the player on, while the page is visible.
 * It goes through the Web Audio API and not an `<audio>` element, which leaves a gap in a loop,
 * ignores its volume on an iPhone, and shows the music in the media controls of a phone.
 */
export function startGameAudio(): GameAudio {
  let context: AudioContext | null = null
  let isStopped = false
  let music: PlayingMusic | null = null
  let isMusicLoading = false
  const sounds = new Map<SoundFile, Promise<AudioBuffer | null>>()
  const lastPlayedAt = new Map<SoundFile, number>()

  async function download(url: string, decoder: BaseAudioContext): Promise<AudioBuffer | null> {
    try {
      const response = await fetch(url)
      return response.ok ? await decoder.decodeAudioData(await response.arrayBuffer()) : null
    } catch {
      // The game is complete without its sound.
      return null
    }
  }

  /** `null` in a browser that refuses the rate. */
  function musicDecoder(): BaseAudioContext | null {
    try {
      return new OfflineAudioContext(2, 1, MUSIC_SAMPLE_RATE)
    } catch {
      return null
    }
  }

  function loadSound(file: SoundFile, decoder: BaseAudioContext) {
    let sound = sounds.get(file)
    if (sound === undefined) {
      sound = download(soundUrl(file), decoder).then((buffer) => {
        if (buffer === null) {
          sounds.delete(file)
        }
        return buffer
      })
      sounds.set(file, sound)
    }
    return sound
  }

  async function startMusic(output: AudioContext) {
    if (music !== null || isMusicLoading) {
      return
    }
    isMusicLoading = true
    const buffer = await download(MUSIC_URL, musicDecoder() ?? output)
    isMusicLoading = false
    // The player may have muted it, or left, during the download.
    if (buffer === null || isStopped || !isAudioOn('music')) {
      return
    }
    const source = output.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.loopStart = MUSIC_LOOP.start
    source.loopEnd = MUSIC_LOOP.end
    const gain = output.createGain()
    gain.gain.value = 0
    gain.gain.setTargetAtTime(MUSIC_VOLUME, output.currentTime, MUSIC_FADE_IN_SECONDS / 4)
    source.connect(gain).connect(output.destination)
    // Lets the context rest once the last sound is muted.
    source.onended = update
    source.start(0, MUSIC_LOOP.start)
    music = { source, gain }
  }

  function stopMusic(output: AudioContext) {
    if (music === null) {
      return
    }
    const { source, gain } = music
    music = null
    const now = output.currentTime
    gain.gain.setTargetAtTime(0, now, MUSIC_FADE_OUT_SECONDS / 4)
    source.stop(now + MUSIC_FADE_OUT_SECONDS)
  }

  /** Brings what plays in line with the settings and the page. */
  function update() {
    if (context === null) {
      return
    }
    const isAnythingOn = isAudioOn('music') || isAudioOn('effects')
    if (document.visibilityState === 'hidden' || (!isAnythingOn && music === null)) {
      void context.suspend().catch(() => undefined)
      return
    }
    // Also after an iPhone interrupted it, for a call.
    if (context.state !== 'running') {
      void context.resume().catch(() => undefined)
    }
    if (isAudioOn('music')) {
      void startMusic(context)
    } else {
      stopMusic(context)
    }
  }

  /** Creates the context if anything is on, then updates it. */
  function start() {
    if (context === null && (isAudioOn('music') || isAudioOn('effects'))) {
      if ('audioSession' in navigator) {
        // On an iPhone: silent with the ringer off, and beside the player's own music.
        ;(navigator.audioSession as { type: string }).type = 'ambient'
      }
      context = new AudioContext()
    }
    update()
  }

  function onGesture() {
    if (context?.state !== 'running') {
      start()
    }
  }

  async function play({ file, volume }: GameSound) {
    const output = context
    if (output === null || !isAudioOn('effects') || document.visibilityState === 'hidden') {
      return
    }
    const askedAt = performance.now()
    if (askedAt - (lastPlayedAt.get(file) ?? -Infinity) < SAME_SOUND_GAP_MS) {
      return
    }
    lastPlayedAt.set(file, askedAt)
    const buffer = await loadSound(file, output)
    if (buffer === null || isStopped || performance.now() - askedAt > LATEST_START_MS) {
      return
    }
    // Sounds started while it is suspended would all play at once when it resumes.
    if (output.state !== 'running') {
      return
    }
    const source = output.createBufferSource()
    source.buffer = buffer
    const gain = output.createGain()
    gain.gain.value = volume
    source.connect(gain).connect(output.destination)
    source.start()
  }

  // A test or an old browser has none.
  if (typeof AudioContext === 'undefined') {
    return { play: () => undefined, stop: () => undefined }
  }

  GESTURES.forEach((name) => document.addEventListener(name, onGesture, true))
  document.addEventListener('visibilitychange', update)
  // The music whose download failed.
  window.addEventListener('online', update)
  const unsubscribe = onAudioSettingsChange(start)
  // The press that opened the game, such as the one on "Start now".
  if (navigator.userActivation?.hasBeenActive) {
    onGesture()
  }

  return {
    play: (sound) => void play(sound),
    stop: () => {
      isStopped = true
      GESTURES.forEach((name) => document.removeEventListener(name, onGesture, true))
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('online', update)
      unsubscribe()
      void context?.close()
      context = null
    },
  }
}
