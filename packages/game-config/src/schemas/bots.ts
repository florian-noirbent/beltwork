import { z } from 'zod'

/** A whole number of thousandths, from 0 to 1000. */
const permilleSchema = z.int().min(0).max(1000)

/** An inclusive range of whole numbers, from which a value is drawn. */
const rangeSchema = (min: number, max: number) =>
  z
    .strictObject({ min: z.int().min(min).max(max), max: z.int().min(min).max(max) })
    .refine((range) => range.min <= range.max, { message: 'min must be at most max' })

/**
 * How many bots play and how they come and go.
 *
 * - `min_daily_active_players`: the floor. Bots fill the gap between the real players active in
 *   the last 24 hours and this number; at or above it, every bot retires over time.
 * - `max_new_bots_per_hour`: how fast missing bots are created, so they do not appear at once.
 * - `max_retired_per_hour`: how fast surplus bots leave when real players join.
 * - `surplus_tolerance`: how many bots above the need are left alone, so that a count of real
 *   players that moves by a few every hour does not retire and create stations all day. Nothing is
 *   tolerated once no bot is needed.
 * - `daily_replacement_permille`: the share of the active bots that leave every day and are
 *   replaced by new ones, so old and new stations both exist.
 * - `max_concurrent_sessions`: the most bot sessions one process plays at once.
 * - `min_minutes_between_sessions`: the least time a bot stays away between two sessions.
 * - `default_name_permille`: the share of the bots that keep the default name of a new guest, as
 *   many players do. The others get a made-up pseudonym.
 * - `count_in_contract_budgets`: whether a bot counts as a daily active player when the delivery
 *   contracts of a week are sized.
 */
const populationSchema = z.strictObject({
  min_daily_active_players: z.int().min(0),
  max_new_bots_per_hour: z.int().positive(),
  max_retired_per_hour: z.int().positive(),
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
 * - `max_chat_calls_per_session`: a hard cap over every profile's own range.
 * - `max_calls_per_day`: the calls all bots may make in one UTC day. Above it, bots play on with
 *   their last strategy and do not chat.
 * - `journal_entries` and `chat_messages`: how many of the latest ones a prompt holds.
 * - `memory_max_chars`: the size of the memory text a bot carries from call to call.
 * - `log_retention_days`: how long recorded sessions, actions and calls are kept.
 */
const aiSchema = z.strictObject({
  max_chat_calls_per_session: z.int().min(0),
  max_calls_per_day: z.int().min(0),
  journal_entries: z.int().positive(),
  chat_messages: z.int().positive(),
  memory_max_chars: z.int().positive(),
  log_retention_days: z.int().positive(),
})

/** A text that a prompt holds. */
const textSchema = z.string().min(1)

/**
 * What the model writes the character of a new bot from (its personality and backstory).
 *
 * - `lore`: the world of the game, as the prompt tells it.
 * - `traits`: groups of traits. A new bot draws one value of each.
 * - `personality_max_chars`, `backstory_max_chars`: the sizes of the two texts.
 */
const charactersSchema = z.strictObject({
  personality_max_chars: z.int().positive(),
  backstory_max_chars: z.int().positive(),
  lore: textSchema,
  traits: z.array(z.strictObject({ name: textSchema, values: z.array(textSchema).min(1) })).min(1),
})

/** What a profile's bots do for a living, which sets the strategy they start with. */
export const botArchetypeSchema = z.enum(['miner', 'refiner', 'hauler', 'contractor', 'builder'])

export type BotArchetype = z.infer<typeof botArchetypeSchema>

/** A whole number of units, at least zero. */
const unitsSchema = z.int().min(0)

/** An id of another config file. `bot-strategies-exist` checks what it names. */
const idSchema = z.string().min(1)

/**
 * What a bot wants in one session. A new bot starts with the default of its archetype
 * (`default_strategies`), and the strategy model changes it from session to session. The bot's fixed rules carry it out,
 * so every list is a wish that they check against the station, the market and the reserves.
 *
 * - `plan`: the idea in a sentence or two, for the records.
 * - `build`: the levels to reach, in order. The rules add what a level requires.
 * - `produce`: the stock to hold of a component; the factories work towards it.
 * - `sell`: what may be sold, and how many units to keep.
 * - `buy`: the stock to hold of a resource bought at a hub, and the highest unit price (0: none).
 * - `mine`: the raw resources to mine when nothing is lacking. Empty: whatever sells best.
 * - `deliver`: the resources whose cycler contract to fill.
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

/**
 * The numbers of the fixed rules that play a strategy, the same for every profile.
 *
 * - `absence_hours`: how long a bot is away between two sessions, for which its factories get work.
 * - `surplus_keep_units`: the units kept of a resource nobody asked for when storage runs full.
 * - `min_trip_value_credits`: the least proceeds for which a freighter leaves with sales only.
 * - `purchase_wallet_permille`: the share of the wallet that one trip may spend on materials.
 * - `haul_wallet_permille`, `haul_min_units`, `haul_min_margin_permille`: the share of the wallet,
 *   the smallest load and the least margin over the price paid of a haul between hubs.
 * - `processing_min_margin_permille`: the least margin of the products over inputs bought for them.
 * - `delivery_min_units`: the least units a freighter takes to the cycler, unless fewer fill the
 *   contracts or the last chance of the week comes within `absence_hours`.
 * - `scans_per_act`: how many new asteroids a bot scans each time it looks at its station.
 * - `scan_refresh_minutes`: the age from which it scans an asteroid again before it mines it.
 * - `choice_slack_permille`: how far below the best an option may score and still be picked, at
 *   random, so that bots in the same place do not all do the same.
 * - `low_efficiency_permille`: the station efficiency below which power or cooling goes first.
 */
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
})

export type BotPlayConfig = z.infer<typeof playSchema>

/**
 * A kind of bot player.
 *
 * - `weight`: how often new bots get the profile, relative to the others.
 * - `persona`: how the bot likes to play, in the second person, for the strategy and chat prompts.
 *   It never gives the bot a life outside the game: a bot does not claim to be a person.
 * - `sessions_per_day`, `session_minutes`: ranges drawn for every day and every session.
 * - `active_hours_utc`: the hours of the day at which its sessions may start.
 * - `skip_day_permille`: the chance that it does not play on a day.
 * - `acts_per_session`: how often it looks at its station during a session.
 * - `water_reserve_units`: the water it keeps for its reactor and life support.
 * - `storage_high_permille`: the storage use above which it stops mining and sells surplus.
 * - `mistake_permille`: the chance that it leaves out an action it could have done, as people do.
 * - `chat_permille`: the share of its bots that chat; `chat_calls_per_session` is their range.
 */
const botProfileSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  weight: z.int().positive(),
  archetype: botArchetypeSchema,
  persona: z.string().min(1),
  sessions_per_day: rangeSchema(1, 6),
  session_minutes: rangeSchema(5, 120),
  active_hours_utc: z.array(z.int().min(0).max(23)).min(1),
  skip_day_permille: permilleSchema,
  acts_per_session: rangeSchema(1, 30),
  water_reserve_units: z.int().min(0),
  storage_high_permille: permilleSchema,
  mistake_permille: permilleSchema,
  chat_permille: permilleSchema,
  chat_calls_per_session: rangeSchema(0, 10),
})

/** `bots.json`: the bot players that keep a young world alive. Never served to a client. */
export const botsConfigSchema = z
  .strictObject({
    population: populationSchema,
    ai: aiSchema,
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
