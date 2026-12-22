import type { Random01 } from '@beltwork/bots'
import { drawInt, drawItem } from './random.js'

/**
 * Pseudonyms for bot players: words, invented words, digits and the case styles that players use.
 * No list holds a given name with a family name, so no result is a real person's full name.
 *
 * This file is public, so what it can produce is known. The lists are common words and the
 * patterns common habits, so a real player's name matches them too: a match is a guess about an
 * account and never a proof.
 */

const FIRST_WORDS =
  'amber ancient angry arctic ashen atomic autumn blue bold brave broken bronze busy calm carbon cheap clever cloudy cold copper cosmic crimson curious daily dark deep distant dizzy double drifting dusty eager early electric empty fading fast final flying foggy frozen fuzzy gentle ghost giant golden grumpy happy hasty heavy hidden hollow humble hungry icy idle iron jolly junior late lazy lonely lost loud lucky lunar mad magic midnight mighty misty moody neon noisy northern odd old orange outer pale patient pixel plain polar proud purple quick quiet rapid red restless rogue royal rusty salty shady sharp shiny silent silver simple sleepy slow smoky sneaky solar solid spare spicy stray stubborn sunny super tiny tired turbo urban velvet violet wandering warm wild windy winter wired wobbly wooden yellow'.split(
    ' ',
  )

const SECOND_WORDS =
  'anchor antenna anvil apple arrow atlas axe badger bagel barrel beacon bear beetle biscuit bishop bison bolt bottle bucket button cactus candle captain carrot cat chimney cipher cloud cobra comet compass cookie corsair cougar coyote crow daemon dingo dragon drifter driver drone duck eagle echo ember engine falcon ferret fiddler fox freighter gecko gopher goose hammer harbor hawk hermit heron hornet hound husky jackal jester kettle knight koala lantern lemon lizard llama lynx magnet magpie mango marmot mechanic meteor miner mole monk moose moth muffin nomad noodle nova oracle orbit otter owl panda parrot pebble pelican penguin pepper phantom pickle pigeon pilot piston potato prophet puffin quasar rabbit raccoon radar ranger raven rhino rider robin rocket rover sailor salmon scout shadow shark sloth smith snail socket sparrow spider squid storm tailor tiger toaster tractor trader turnip turtle vector viper voyager waffle walrus wanderer weasel welder whale widget wizard wolf wombat wrench yeti zebra'.split(
    ' ',
  )

const ONSETS =
  'b br c d dr f fr g gr h j k kr l m n p pr qu r s sh sk st t th tr v vr w x y z'.split(' ')
const VOWELS = 'a a a e e e i i o o o u ae ei io y'.split(' ')
const ENDINGS =
  'n r x s th k l m nd rn sh ck ro na ra ven dor lin mir tek zor wyn rik sso ll'.split(' ')

/** Pieces of words that no name may hold, looked for once digits are read as letters. */
const REFUSED_PIECES =
  'anal anus arse asshole bastard bitch boob chink cock coon cripple cum cunt dick dildo dyke fag fuck gook hitler hoe homo isis jap jew jizz kike kkk klan nazi negr nig niga nigg paki pedo penis piss porn puss queer rape rapi rapy retard sex shit slut spic suicid tits tranny twat vagin wank whor'.split(
    ' ',
  )

/** Numbers with a meaning that a neutral name should not carry. */
const REFUSED_NUMBERS: ReadonlySet<string> = new Set(['14', '18', '69', '88', '420', '666', '1488'])

const LETTER_OF_DIGIT: Readonly<Record<string, string>> = {
  0: 'o',
  1: 'i',
  3: 'e',
  4: 'a',
  5: 's',
  7: 't',
}

/**
 * Whether a name holds none of the pieces and numbers that no bot may be called by.
 *
 * @param name The name.
 * @returns `false` when it must not be used.
 */
export function isAcceptableName(name: string): boolean {
  const letters = name
    .toLowerCase()
    .replace(/[0-9]/g, (digit) => LETTER_OF_DIGIT[digit] ?? '')
    .replace(/[^a-z]/g, '')
  const numbers = name.match(/\d+/g) ?? []
  return (
    !REFUSED_PIECES.some((piece) => letters.includes(piece)) &&
    !numbers.some((number) => REFUSED_NUMBERS.has(number))
  )
}

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** A short word that exists in no language on purpose, such as `veldor` or `skarix`. */
function inventedWord(random: Random01): string {
  const middle =
    random() < 0.6 ? drawItem(ONSETS, random).slice(0, 1) + drawItem(VOWELS, random) : ''
  return drawItem(ONSETS, random) + drawItem(VOWELS, random) + middle + drawItem(ENDINGS, random)
}

/** One to four digits, the shorter ones more often. */
function digits(random: Random01): string {
  const top = drawItem([9, 99, 99, 99, 999, 9999], random)
  return String(drawInt({ min: 1, max: top }, random))
}

/** The ways of writing a name, repeated in proportion to how often each is used. */
const PATTERNS: readonly ((random: Random01) => string)[] = [
  // RustyComet, rustycomet, rusty_comet, Rusty Comet
  (random) =>
    capitalized(drawItem(FIRST_WORDS, random)) + capitalized(drawItem(SECOND_WORDS, random)),
  (random) => drawItem(FIRST_WORDS, random) + drawItem(SECOND_WORDS, random),
  (random) => `${drawItem(FIRST_WORDS, random)}_${drawItem(SECOND_WORDS, random)}`,
  (random) =>
    `${capitalized(drawItem(FIRST_WORDS, random))} ${capitalized(drawItem(SECOND_WORDS, random))}`,
  // comet42, Comet_42, RustyComet7
  (random) => drawItem(SECOND_WORDS, random) + digits(random),
  (random) => capitalized(drawItem(SECOND_WORDS, random)) + digits(random),
  (random) => `${capitalized(drawItem(SECOND_WORDS, random))}_${digits(random)}`,
  (random) =>
    capitalized(drawItem(FIRST_WORDS, random)) +
    capitalized(drawItem(SECOND_WORDS, random)) +
    digits(random),
  // Veldor, veldor, veldor88, Veldor Comet, TheVeldor
  (random) => capitalized(inventedWord(random)),
  (random) => capitalized(inventedWord(random)),
  (random) => inventedWord(random),
  (random) => inventedWord(random),
  (random) => inventedWord(random) + digits(random),
  (random) => capitalized(inventedWord(random)) + digits(random),
  (random) => `${inventedWord(random)}_${drawItem(SECOND_WORDS, random)}`,
  (random) => `The${capitalized(drawItem(SECOND_WORDS, random))}`,
  // two nouns: CactusRadar, cactus.radar
  (random) =>
    capitalized(drawItem(SECOND_WORDS, random)) + capitalized(drawItem(SECOND_WORDS, random)),
  (random) => `${drawItem(SECOND_WORDS, random)}.${drawItem(SECOND_WORDS, random)}`,
]

/**
 * Makes a pseudonym. Two calls can give the same one: the caller checks that it is free.
 *
 * @param random Random source.
 * @returns A display name that the account settings would accept.
 */
export function generateBotName(random: Random01): string {
  for (;;) {
    const name = drawItem(PATTERNS, random)(random)
    if (isAcceptableName(name)) {
      return name
    }
  }
}
