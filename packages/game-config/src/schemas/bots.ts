import { z } from 'zod'

const permilleSchema = z.int().min(0).max(1000)

/** Inclusive, in whole numbers. */
const rangeSchema = (min: number, max: number) =>
  z
    .strictObject({ min: z.int().min(min).max(max), max: z.int().min(min).max(max) })
    .refine((range) => range.min <= range.max, { message: 'min must be at most max' })

/**
 * How many bots play and how they come and go.
 *
 * - `min_daily_active_players`: bots fill the gap between the real players and this number. Above
 *   it, every bot retires.
 * - `surplus_tolerance`: bots above the need that are left alone, so that a small change of the
 *   real players does not retire and create stations every day.
 * - `daily_replacement_permille`: the share of the active bots replaced every day.
 * - `max_concurrent_sessions`: per process.
 * - `default_name_permille`: the share of the bots that keep the default name of a guest.
 * - `count_in_contract_budgets`: whether a bot counts as a daily active player when contracts are
 *   sized.
 */
const populationSchema = z.strictObject({
  min_daily_active_players: z.int().min(0),
  surplus_tolerance: z.int().min(0),
  daily_replacement_permille: permilleSchema,
  max_concurrent_sessions: z.int().positive(),
  min_minutes_between_sessions: z.int().min(0),
  default_name_permille: permilleSchema,
  count_in_contract_budgets: z.boolean(),
})

/**
 * The limits of the calls to the language model.
 *
 * - `max_chat_calls_per_session`: a cap over every profile's own range.
 * - `max_calls_per_day`: for all bots, per UTC day. Above it, bots play on with their last strategy
 *   and do not chat.
 * - `journal_entries`, `chat_messages`: how many of the latest ones a prompt holds.
 * - `memory_max_chars`: the size of the memory a bot carries from call to call.
 */
const aiSchema = z.strictObject({
  max_chat_calls_per_session: z.int().min(0),
  max_calls_per_day: z.int().min(0),
  journal_entries: z.int().positive(),
  chat_messages: z.int().positive(),
  memory_max_chars: z.int().positive(),
  log_retention_days: z.int().positive(),
})

const textSchema = z.string().min(1)

/**
 * How bots talk in the world chat.
 *
 * - `message_max_chars`: a longer message is not sent.
 * - `fresh_minutes`: how old the last message of another player may be to get a reaction.
 * - `react_permille`: the share of the looks at a fresh chat that react to it.
 * - `ask_permille`: the share of the other looks that ask something. The rest tells something.
 * - `topics`: what a question or a remark is about, drawn at random.
 */
const chatSchema = z.strictObject({
  message_max_chars: z.int().positive().max(280),
  fresh_minutes: z.int().positive(),
  react_permille: permilleSchema,
  ask_permille: permilleSchema,
  topics: z.array(textSchema).min(1),
})

/**
 * What the model writes the character of a new bot from. A bot draws one value of each group of
 * `traits`.
 */
const charactersSchema = z.strictObject({
  personality_max_chars: z.int().positive(),
  traits: z.array(z.strictObject({ name: textSchema, values: z.array(textSchema).min(1) })).min(1),
})

/** Sets the strategy a bot starts with. */
const botArchetypeSchema = z.enum(['miner', 'refiner', 'hauler', 'contractor', 'builder'])

const unitsSchema = z.int().min(0)

const idSchema = z.string().min(1)

/**
 * What a bot wants in one session. The strategy model changes it, and the bot's fixed rules check
 * every wish against the station, the market and the reserves.
 *
 * - `plan`: the idea in words, for the records.
 * - `build`: the levels to reach, in order. The rules add what a level requires.
 * - `produce`: the stock to hold of a component.
 * - `sell`: what may be sold, and how many units to keep.
 * - `buy`: the stock to hold of a resource, and the highest unit price (0: none).
 * - `mine`: the raw resources to mine when nothing is lacking. Empty: whatever sells best.
 * - `deliver`: the resources whose contract to fill.
 * - `haul`: whether to buy at one hub to sell at another.
 */
export const botStrategySchema = z.strictObject({
  plan: z.string(),
  build: z.array(z.strictObject({ building: idSchema, level: z.int().min(1) })),
  produce: z.array(z.strictObject({ resource: idSchema, units: unitsSchema })),
  sell: z.array(z.strictObject({ resource: idSchema, keep: unitsSchema })),
  buy: z.array(z.strictObject({ resource: idSchema, units: unitsSchema, max_price: unitsSchema })),
  mine: z.array(idSchema),
  deliver: z.array(idSchema),
  haul: z.boolean(),
})

const playSchema = z.strictObject({
  absence_hours: z.int().positive(),
  surplus_keep_units: unitsSchema,
  min_trip_value_credits: z.int().min(0),
  purchase_wallet_permille: permilleSchema,
  haul_wallet_permille: permilleSchema,
  haul_min_units: z.int().positive(),
  haul_min_margin_permille: permilleSchema,
  processing_min_margin_permille: permilleSchema,
  delivery_min_units: z.int().positive(),
  scans_per_act: z.int().min(0),
  scan_refresh_minutes: z.int().positive(),
  choice_slack_permille: permilleSchema,
  low_efficiency_permille: permilleSchema,
  /** The chance that a look at a parked station with thrusters sets a course (ADR-0020). */
  course_permille: permilleSchema,
  /** The shortest course worth setting. */
  course_min_units: z.int().positive(),
  /** A hub that is farther away may be the way to go. */
  course_hub_distance_units: z.int().positive(),
  /** The chance that a look asks for a help crate when one is offered (ADR-0023). */
  help_ask_permille: permilleSchema,
  /** The chance that a look sends a help crate that the station can spare. */
  help_send_permille: permilleSchema,
})

export type BotPlayConfig = z.infer<typeof playSchema>

/**
 * A kind of bot player.
 *
 * - `weight`: relative to the other profiles.
 * - `persona`: how the bot likes to play, in the second person, for the prompts. It never gives the
 *   bot a life outside the game.
 * - `sessions_per_day`, `session_minutes`, `chat_calls_per_session`: ranges.
 * - `rest_days_per_week`: the days of each week without a session. Each bot has its own.
 * - `acts_per_session`: how often it looks at its station.
 * - `water_reserve_units`: kept for its reactor and life support.
 * - `storage_high_permille`: the storage use above which it stops mining, sells surplus and
 *   throws away what does not sell.
 * - `mistake_permille`: the chance that it leaves out an action.
 * - `chat_permille`: the share of its bots that chat.
 */
const botProfileSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  weight: z.int().positive(),
  archetype: botArchetypeSchema,
  persona: z.string().min(1),
  sessions_per_day: rangeSchema(1, 12),
  session_minutes: rangeSchema(5, 120),
  active_hours_utc: z.array(z.int().min(0).max(23)).min(1),
  rest_days_per_week: z.int().min(0).max(6),
  acts_per_session: rangeSchema(1, 30),
  water_reserve_units: z.int().min(0),
  storage_high_permille: permilleSchema,
  mistake_permille: permilleSchema,
  chat_permille: permilleSchema,
  chat_calls_per_session: rangeSchema(0, 10),
})

/** The bot players. Never served to a client. */
export const botsConfigSchema = z
  .strictObject({
    population: populationSchema,
    ai: aiSchema,
    chat: chatSchema,
    play: playSchema,
    characters: charactersSchema,
    default_strategies: z.record(botArchetypeSchema, botStrategySchema),
    profiles: z.array(botProfileSchema).min(1),
  })
  .superRefine(({ profiles }, context) => {
    const seen = new Set<string>()
    profiles.forEach((profile, index) => {
      if (seen.has(profile.id)) {
        context.addIssue({
          code: 'custom',
          path: ['profiles', index, 'id'],
          message: `duplicate id "${profile.id}"`,
        })
      }
      seen.add(profile.id)
    })
  })

export type BotsConfig = z.infer<typeof botsConfigSchema>
export type BotProfileConfig = BotsConfig['profiles'][number]
