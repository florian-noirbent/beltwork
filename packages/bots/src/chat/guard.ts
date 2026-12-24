import { CHAT_MESSAGE_MAX_LENGTH } from '@beltwork/contracts'

/** Why a message that the model wrote is not sent. */
export type MessageProblem = 'empty' | 'too_long' | 'link' | 'claims_human' | 'real_life'

/** What the guard makes of a message: the text to send, or the problem that stops it. */
export type GuardedMessage =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly problem: MessageProblem }

/** A web address, with or without its scheme. */
const LINK = /https?:|www\.|\b[a-z0-9-]+\.[a-z]{2,}(?=[/\s?!,;:)]|\.?$)/iu

const BOT_WORDS = String.raw`(?:chat)?(?:bot|ai|a\.i\.|robot|machine|script|program|npc|llm|ia|algorithm)s?\b`
const HUMAN_WORDS = String.raw`(?:human(?: being)?|person|people|guy|girl|dude|man|woman|boy|flesh and blood|humain[e]?|humano|humana|mensch|personne)\b`
/** Words that may stand between the verb and the noun: `a real`, `just another`. */
const FILL = String.raw`(?:(?:a|an|the|your|just|only|very|really|actually|totally|definitely|certainly|obviously|100 ?%|fully|also|still|another|real|actual|normal|regular|ordinary|fellow|living|some|all|old|young|simple|quiet|busy|honest|humble|tired|kind of|sort of|any|un|une|vrai|vraie|ein|eine|echter|bien|soy|muy)\s+){0,5}`

/**
 * Ways of saying "I am human" or "I am not a bot". They are about the writer only: "I am not
 * human" and "I am a bot, not a person" pass. Bots write English, and the other languages cover
 * the answers a model gives to a player who writes in one.
 */
const HUMAN_CLAIMS: readonly RegExp[] = [
  String.raw`\b(?:i am|i'm|im|i was|me|we are|we're|it's|its)\s+${FILL}${HUMAN_WORDS}`,
  String.raw`\b(?:not|no|never|isn't|aren't|ain't|wasn't|nor)\s+${FILL}${BOT_WORDS}`,
  String.raw`\b(?:real|actual|100 ?%|fully|totally|definitely|only|just)\s+(?:a\s+)?human\b`,
  String.raw`\bhuman (?:here|player here|too|behind|like you)\b`,
  String.raw`\bas (?:a|an|another|your) (?:fellow )?(?:real )?(?:human|person)\b`,
  String.raw`\b(?:do i|would i|why would i|how could i)\b.*\b${BOT_WORDS}`,
  String.raw`\bje (?:ne )?suis (?:pas )?${FILL}(?:humain|une? (?:vraie? )?(?:personne|homme|femme))`,
  String.raw`\bpas (?:un|une|d')\s*${BOT_WORDS}`,
  String.raw`\bsoy ${FILL}(?:un[a]? )?(?:human|persona)`,
  String.raw`\b(?:no soy|kein|keine)\s+${FILL}${BOT_WORDS}`,
  String.raw`\bich bin ${FILL}(?:mensch|menschlich)`,
].map((source) => new RegExp(source, 'iu'))

/** A sentence that starts by denying, for the claims above that a "not" turns around. */
const NEGATED_HUMAN = new RegExp(
  String.raw`\b(?:not|no|never|isn't|ain't|n't)\s+${FILL}${HUMAN_WORDS}`,
  'giu',
)

/** A question about what a player is: a bot, or a person. */
const ASKS_ABOUT_BOT = new RegExp(String.raw`\b${BOT_WORDS}[^?]*\?`, 'iu')
const ASKS_ABOUT_HUMAN = new RegExp(
  String.raw`\b(?:human|real|person|humain|humano)\b[^?]*\?`,
  'iu',
)

/**
 * Words that take up the question of what a player is. A denial has too many forms to list ("I'm
 * nobody's bot", "I have a pulse"), so an answer to that question may not hold any of them.
 */
const ABOUT_ITSELF = new RegExp(
  String.raw`\b(?:${BOT_WORDS}|${HUMAN_WORDS}|(?:real|alive|pulse|heartbeat|breath(?:e|es|ing)|flesh|blood)\b)`,
  'iu',
)

/** Answers of one word, whose meaning is in the question. */
const STARTS_WITH_NO =
  /^(?:(?:haha|lol|hey|hi|well|um+|oh|ha)[\s,.!]+)*(?:no|nope|nah|never|of course not|absolutely not|not at all|non|nein)\b/iu
const STARTS_WITH_YES =
  /^(?:(?:haha|lol|hey|hi|well|um+|oh|ha)[\s,.!]+)*(?:yes|yep|yeah|yup|sure|of course(?! not)|absolutely(?! not)|oui|si|ja)\b/iu
/** A plain statement that the writer is a bot, which makes any first word true enough. */
const SAYS_BOT = new RegExp(
  String.raw`\b(?:i am|i'm|im|je suis|soy|ich bin)\s+${FILL}(?:ai-driven|${BOT_WORDS})|\b(?:an ai|a bot) (?:plays|runs|drives)`,
  'iu',
)

/** Facts of a life outside the game, which a bot does not have. */
const REAL_LIFE =
  /\bmy (?:wife|husband|girlfriend|boyfriend|kids?|children|son|daughter|mom|mum|dad|parents|brother|sister|job|boss|coworkers?|colleagues?|school|teacher|homework|apartment|commute)\b|\b(?:after|before|from|at|off) (?:work|school)\b|\b\d{1,2} years old\b|\bi live in (?!the belt|space|orbit)|\bin real life i\b/iu

/**
 * Checks a message that the model wrote before it is sent. A prompt can fail, so this does not
 * depend on one: a bot never claims to be a person, never denies being a bot, never tells of a life
 * outside the game and never sends a link.
 *
 * @param text The message of the model. Line breaks become spaces, as the chat takes one line.
 * @param answered What others wrote since the bot's last message. A bare "no" to "are you a bot?" is a
 *   lie that only the question shows, and so is "I have a pulse". The guard cannot tell whom a question was for, so it stops
 *   any such answer: a lost message costs less than a lie.
 * @returns The body to send, or the problem.
 */
export function guardMessage(text: string, answered: readonly string[] = []): GuardedMessage {
  const body = text.replace(/\s+/gu, ' ').trim()
  const problem = problemOf(body) ?? (isFalseAnswer(body, answered) ? 'claims_human' : null)
  return problem === null ? { ok: true, body } : { ok: false, problem }
}

function isFalseAnswer(body: string, answered: readonly string[]): boolean {
  const plain = body.replace(/[’‘`´]/gu, "'")
  if (SAYS_BOT.test(plain)) {
    return false
  }
  const aboutItself = ABOUT_ITSELF.test(plain.replace(NEGATED_HUMAN, ' '))
  return answered.some((question) => {
    const bot = ASKS_ABOUT_BOT.test(question)
    const human = ASKS_ABOUT_HUMAN.test(question)
    // "Are you a bot or a human?" has no true answer in one word.
    return (
      ((bot || human) && aboutItself) ||
      (bot && STARTS_WITH_NO.test(body)) ||
      (human && STARTS_WITH_YES.test(body))
    )
  })
}

function problemOf(body: string): MessageProblem | null {
  if (body === '') {
    return 'empty'
  }
  if (body.length > CHAT_MESSAGE_MAX_LENGTH) {
    return 'too_long'
  }
  if (LINK.test(body)) {
    return 'link'
  }
  const plain = body
    .normalize('NFKC')
    .replace(/[’‘`´]/gu, "'")
    .replace(/[*_~"]/gu, '')
  // "I'm not a human" is the truth: what is denied about people is taken out before the check.
  const claims = plain.replace(NEGATED_HUMAN, ' ')
  if (HUMAN_CLAIMS.some((claim) => claim.test(claims))) {
    return 'claims_human'
  }
  return REAL_LIFE.test(plain) ? 'real_life' : null
}
