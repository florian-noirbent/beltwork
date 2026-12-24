import type { Random01 } from '@beltwork/bots'
import type { BotsConfig } from '@beltwork/game-config'

const DAY_MS = 24 * 60 * 60 * 1000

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

/**
 * Decides how many bots to create and to retire in one run of the population loop, which runs once
 * a day.
 *
 * - Below the target, the missing bots are created. Above it by more than `surplus_tolerance`, bots
 *   retire down to that margin, which keeps a daily count that moves by a few players from retiring
 *   and creating stations every day. With a target of 0 there is no margin: every bot retires.
 * - Otherwise `daily_replacement_permille` of the bots are replaced, the fraction of a bot by
 *   chance. There is none within half a day of the last one, so a restart, which runs the loop
 *   again, does not repeat it.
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
  const nothing = { target, create: 0, retireSurplus: 0, replace: 0 }

  if (state.activeBots < target) {
    return { ...nothing, create: target - state.activeBots }
  }
  if (state.activeBots > kept) {
    return { ...nothing, retireSurplus: state.activeBots - kept }
  }
  if (
    state.lastReplacementAt === null ||
    state.now.getTime() - state.lastReplacementAt.getTime() < DAY_MS / 2
  ) {
    return nothing
  }
  const wanted = (state.activeBots * population.daily_replacement_permille) / 1000
  return { ...nothing, replace: Math.floor(wanted) + (random() < wanted % 1 ? 1 : 0) }
}
