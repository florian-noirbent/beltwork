import musicUrl from './files/music.mp3?url&no-inline'
import type { SoundFile } from './gameSounds'

/** `no-inline`, because the Content-Security-Policy refuses to fetch a `data:` address. */
const urls = import.meta.glob<string>(['./files/*.mp3', '!./files/music.mp3'], {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
})

export const MUSIC_URL = musicUrl

export function soundUrl(file: SoundFile): string {
  return urls[`./files/${file}.mp3`]
}
