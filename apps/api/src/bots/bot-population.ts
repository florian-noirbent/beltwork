import type { Random01 } from '@beltwork/bots'
import type { BotsConfig } from '@beltwork/game-config'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** The state of the world that the population plan depends on, all read from the database. */
export type PopulationState = {
  readonly now: Date
  /** Real players, guests included, with a connection in the last 24 hours. */
  readonly realActivePlayers: number
  readonly activeBots: number
  readonly createdLastHour: number
  /** Bots retired in the last hour, for any reason. */
  readonly retiredLastHour: number
  /**
   * The last daily replacement, or the creation of the oldest active bot when there was none yet.
   * `null` without a bot.
   */
  readonly lastReplacementAt: Date | null
}

/** What one run of the population loop does. */
export type PopulationPlan = {
  /** How many active bots the world needs now. */
  readonly target: number
  readonly create: number
  /** Bots to retire because real players joined. */
  readonly retireSurplus: number
  /** Bots to retire for the daily replacement: 0 or 1. */
  readonly replace: number
}

/**
 * How many active bots the world needs: enough that the bots expected to play on a day fill the gap
 * between the real players and the floor. A bot skips some days (`skip_day_permille`), so it counts
 * for the share of days on which its profile plays, averaged over the profiles by their weight: a
 * gap of 50 with a tenth of the days skipped needs 56 active bots.
 *
 * The count is of the active bots and not of the bots seen today, because the bots seen today are
 * few in the morning and would call for more bots every night.
 *
 * @param config `bots.json`.
 * @param realActivePlayers Real players seen in the last 24 hours.
 * @returns The number of active bots, 0 when the real players reach the floor alone.
 */
export function targetBotCount(
  config: Pick<BotsConfig, 'population' | 'profiles'>,
  realActivePlayers: number,
): number {
  const gap = Math.max(0, config.population.min_daily_active_players - realActivePlayers)
  const weight = config.profiles.reduce((sum, profile) => sum + profile.weight, 0)
  const playedPermille =
    config.profiles.reduce(
      (sum, profile) => sum + profile.weight * (1000 - profile.skip_day_permille),
      0,
    ) / weight
  return playedPermille === 0 ? gap : Math.ceil((gap * 1000) / playedPermille)
}

/**
 * Decides how many bots to create and to retire in one run of the population loop.
 *
 * - Below the target, bots are created. Above it by more than `surplus_tolerance`, bots retire down
 *   to that margin, which keeps a daily count that moves by a few players from retiring and
 *   creating stations all day. With a target of 0 there is no margin: every bot retires.
 * - Both keep to their number per hour, counted from the database, so a restart changes nothing.
 *   Each run acts with a chance that makes the average pace twice the limit, so the changes fall at
 *   irregular moments and still reach the limit.
 * - `daily_replacement_permille` of the bots are replaced per day: with an interval between two
 *   replacements of one day divided by that number of bots, none happens in the first half of the
 *   interval, and afterwards it comes at a random moment, half an interval later on average. The
 *   next runs then create the new bot. There is none while bots are missing or in surplus.
 *
 * @param config `bots.json`.
 * @param state The world now.
 * @param runIntervalMs Time between two runs of the loop.
 * @param random Random source.
 * @returns What to do now.
 */
export function planPopulation(
  config: Pick<BotsConfig, 'population' | 'profiles'>,
  state: PopulationState,
  runIntervalMs: number,
  random: Random01,
): PopulationPlan {
  const { population } = config
  const target = targetBotCount(config, state.realActivePlayers)
  const kept = target === 0 ? 0 : target + population.surplus_tolerance
  const nothing = { target, create: 0, retireSurplus: 0, replace: 0 }

  /** How many of `wanted` changes this run makes under a limit per hour. */
  const paced = (wanted: number, perHour: number, lastHour: number) => {
    const mean = (2 * perHour * runIntervalMs) / HOUR_MS
    const now = Math.floor(mean) + (random() < mean % 1 ? 1 : 0)
    return Math.max(0, Math.min(wanted, now, perHour - lastHour))
  }

  if (state.activeBots < target) {
    const missing = target - state.activeBots
    return {
      ...nothing,
      create: paced(missing, population.max_new_bots_per_hour, state.createdLastHour),
    }
  }
  if (state.activeBots > kept) {
    const surplus = state.activeBots - kept
    return {
      ...nothing,
      retireSurplus: paced(surplus, population.max_retired_per_hour, state.retiredLastHour),
    }
  }

  const replacedPerDay = (state.activeBots * population.daily_replacement_permille) / 1000
  if (replacedPerDay === 0 || state.lastReplacementAt === null) {
    return nothing
  }
  const halfInterval = DAY_MS / replacedPerDay / 2
  const isDue =
    state.now.getTime() - state.lastReplacementAt.getTime() >= halfInterval &&
    random() < runIntervalMs / halfInterval
  return { ...nothing, replace: isDue ? 1 : 0 }
}
