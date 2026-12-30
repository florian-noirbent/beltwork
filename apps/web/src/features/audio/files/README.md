# Music and sound files

`music.mp3` was generated for Beltwork, so it has no licence to follow. Every other file is in the
public domain (CC0 1.0): it may be used in a commercial game and passed on, and no credit is
required. Each source page states the licence.

| Source                                                               | Author             | Files                                  |
| -------------------------------------------------------------------- | ------------------ | -------------------------------------- |
| [Sci-Fi Sounds](https://opengameart.org/content/sci-fi-sounds)       | Kenney (kenney.nl) | `build`, `dock`, `freighter`, `launch` |
| [Interface Sounds](https://opengameart.org/content/interface-sounds) | Kenney (kenney.nl) | every other sound                      |
| Both packs of Kenney, layered                                        | Kenney (kenney.nl) | `built`                                |

The sounds were shortened, filtered or layered, and given a short echo. They are mono.

`music.mp3` is a 180 second loop of slow chords and soft, echoing notes with near silence between
them. Its last half
second is repeated before it, and its first half second after it. The player loops inside those margins (`MUSIC_LOOP` of `gameAudio.ts`), so
the silence that an MP3 encoder adds at both ends is never heard. It is encoded at 24 kHz, since it
holds nothing above 4 kHz, and is decoded at that rate to use half the memory.
