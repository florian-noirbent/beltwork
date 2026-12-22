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
 * - `daily_replacement_permille`: the share of the active bots that leave every day and are
 *   replaced by new ones, so old and new stations both exist.
 * - `max_concurrent_sessions`: the most bot sessions one process plays at once.
 * - `count_in_contract_budgets`: whether a bot counts as a daily active player when the delivery
 *   contracts of a week are sized.
 */
const populationSchema = z.strictObject({
  min_daily_active_players: z.int().min(0),
  max_new_bots_per_hour: z.int().positive(),
  max_retired_per_hour: z.int().positive(),
  daily_replacement_permille: permilleSchema,
  max_concurrent_sessions: z.int().positive(),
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

/** What a profile's bots do for a living, the default when the strategy model gives no answer. */
export const botArchetypeSchema = z.enum(['miner', 'refiner', 'hauler', 'contractor', 'builder'])

export type BotArchetype = z.infer<typeof botArchetypeSchema>

/**
 * A kind of bot player.
 *
 * - `weight`: how often new bots get the profile, relative to the others.
 * - `persona`: who the bot is, in the second person, for the strategy and chat prompts.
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
