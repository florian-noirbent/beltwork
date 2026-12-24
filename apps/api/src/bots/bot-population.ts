import type { Random01 } from '@beltwork/bots'
import type { BotsConfig } from '@beltwork/game-config'

/** The state of the world that the population plan depends on, all read from the database. */
export type PopulationState = {
  readonly now: Date
  /** Real players, guests included, with a connection in the last 24 hours. */
  readonly realActivePlayers: number
  readonly activeBots: number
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
  /** Bots to retire for the daily replacement. */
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

/** A replacement closer than this to the last one is left out, so that a restart repeats none. */
const MIN_TIME_BETWEEN_REPLACEMENTS_MS = 20 * 60 * 60 * 1000

/**
 * Decides how many bots to create and to retire in one run of the population loop, which runs once
 * a day.
 *
 * - Below the target, the missing bots are created. Above it by more than `surplus_tolerance`, bots
 *   retire down to that margin, which keeps a daily count that moves by a few players from retiring
 *   and creating stations every day. With a target of 0 there is no margin: every bot retires.
 * - `daily_replacement_permille` of the bots that stay are replaced, the fraction of a bot by
 *   chance. The caller creates a new bot for each one that left.
 *
 * @returns What to do now.
 */
export function planPopulation(
  config: Pick<BotsConfig, 'population' | 'profiles'>,
  state: PopulationState,
  random: Random01,
): PopulationPlan {
  const { population } = config
  const target = targetBotCount(config, state.realActivePlayers)
  const kept = target === 0 ? 0 : target + population.surplus_tolerance
  const staying = Math.min(state.activeBots, kept)
  const isReplacementDue =
    state.lastReplacementAt !== null &&
    state.now.getTime() - state.lastReplacementAt.getTime() >= MIN_TIME_BETWEEN_REPLACEMENTS_MS
  const wanted = (staying * population.daily_replacement_permille) / 1000
  return {
    target,
    create: Math.max(0, target - state.activeBots),
    retireSurplus: Math.max(0, state.activeBots - kept),
    replace: isReplacementDue ? Math.floor(wanted) + (random() < wanted % 1 ? 1 : 0) : 0,
  }
}
