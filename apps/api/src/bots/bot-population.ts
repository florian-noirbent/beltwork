import type { Random01 } from '@beltwork/bots'
import type { BotsConfig } from '@beltwork/game-config'

export type PopulationState = {
  readonly now: Date
  /** In the last 24 hours, guests included. */
  readonly realActivePlayers: number
  readonly activeBots: number
  /**
   * The last daily replacement, or the creation of the oldest active bot when there was none yet.
   * `null` without a bot.
   */
  readonly lastReplacementAt: Date | null
}

type PopulationPlan = {
  readonly target: number
  readonly create: number
  /** Because real players joined. */
  readonly retireSurplus: number
  readonly replace: number
}

/**
 * Enough bots that those expected to play on a day fill the gap to the floor. A bot counts for the
 * share of days on which its profile plays: a gap of 50 with a tenth of the days skipped needs 56.
 * It counts active bots, not bots seen today, which would call for more every night.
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

/** So that a restart repeats none. */
const MIN_TIME_BETWEEN_REPLACEMENTS_MS = 20 * 60 * 60 * 1000

/**
 * Decides how many bots to create and to retire in the daily run.
 *
 * - `surplus_tolerance` keeps a daily count that moves by a few players from retiring and creating
 *   stations every day. With a target of 0 every bot retires.
 * - `daily_replacement_permille` of the bots that stay are replaced, the fraction of a bot by
 *   chance. The caller creates a new bot for each one that left.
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
