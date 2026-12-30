# Music and sound files

Everything here is in the public domain (CC0 1.0): it may be used in a commercial game and passed on,
and no credit is required. Each source page states the licence.

| Source                                                                                 | Author             | Files                                  |
| -------------------------------------------------------------------------------------- | ------------------ | -------------------------------------- |
| [Cosmic Navigation](https://opengameart.org/content/cosmic-navigation) (its loop file) | Synth-thetic       | `music.mp3`                            |
| [Sci-Fi Sounds](https://opengameart.org/content/sci-fi-sounds)                         | Kenney (kenney.nl) | `build`, `dock`, `freighter`, `launch` |
| [Interface Sounds](https://opengameart.org/content/interface-sounds)                   | Kenney (kenney.nl) | every other sound                      |
| Both packs of Kenney, layered                                                          | Kenney (kenney.nl) | `built`                                |

The sounds were shortened, filtered or layered, and given a short echo. They are mono.

`music.mp3` is the 153.6 second loop with its last half second repeated before it and its first half
second repeated after it. The player loops inside those margins (`MUSIC_LOOP` of `gameAudio.ts`), so
the silence that an MP3 encoder adds at both ends is never heard. It is encoded at 24 kHz, since the
track holds nothing above 11 kHz, and is decoded at that rate to use half the memory.
