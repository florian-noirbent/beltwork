import { useEffect } from 'react'
import { onMoment } from '../effects/gameMoments'
import { startGameAudio } from './gameAudio'
import { CLICK_SOUND, MOMENT_SOUNDS } from './gameSounds'

/** What a press sounds on. A disabled button sends no click. */
const PRESSABLE = 'button, a[href], summary, select, input[type="radio"], input[type="checkbox"]'

/** The music and the sounds of the game, while the component is mounted. */
export function useGameAudio(): void {
  useEffect(() => {
    const audio = startGameAudio()
    const stopListening = onMoment((moment) => audio.play(MOMENT_SOUNDS[moment]))
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(PRESSABLE) !== null) {
        audio.play(CLICK_SOUND)
      }
    }
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('click', onClick)
      stopListening()
      audio.stop()
    }
  }, [])
}
