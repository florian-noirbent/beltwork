import type { BotProfileConfig } from '@beltwork/game-config'
import { createStationForPlayer } from '../services/station.service.js'
import { createBot } from './bot-accounts.js'
import { planPopulation } from './bot-population.js'
import {
  countActiveBotsByProfile,
  findBotsWithoutProfile,
  findBotsWithoutStation,
  findRetirableBots,
  readPopulationState,
  retireBot,
  saveProfile,
  type RetirementReason,
} from './bot-store.js'
import type { BotsDeps } from './play-session.js'
import { drawSample, drawWeighted } from './random.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** What the population loop needs of the bots process. */
export type PopulationDeps = Pick<BotsDeps, 'services' | 'config' | 'metrics' | 'random'>

/**
 * One run of the population loop: brings the active bots towards the number the world needs
 * (`planPopulation`). Everything it decides comes from the database, so a restart loses nothing.
 * The caller never runs it twice at once, nor while it starts sessions.
 *
 * @param deps What the loop needs.
 * @param stop Aborts when the process no longer leads: no further bot is created.
 */
export async function reconcilePopulation(deps: PopulationDeps, stop: AbortSignal): Promise<void> {
  const { services, config, metrics, random } = deps
  const now = services.clock.now()
  await repairBots(deps)

  const state = await readPopulationState(services.db, now)
  const plan = planPopulation(config, state, random)

  let missing = plan.create
  if (plan.retireSurplus > 0) {
    const candidates = await findRetirableBots(services.db)
    await retireSome(deps, candidates, plan.retireSurplus, 'real_players_joined', now)
  }
  if (plan.replace > 0) {
    // A bot of less than a day is not replaced: its station would be abandoned as it is founded.
    const candidates = await findRetirableBots(services.db, new Date(now.getTime() - DAY_MS))
    missing += await retireSome(deps, candidates, plan.replace, 'daily_replacement', now)
  }
  for (let index = 0; index < missing && !stop.aborted; index += 1) {
    const { playerId, profileId } = await createBot(services, config, random)
    metrics.created.inc({ profile: profileId })
    services.logger.info({ playerId, profileId }, 'bot_created')
  }

  metrics.populationTarget.set({ kind: 'real_daily_active' }, state.realActivePlayers)
  metrics.populationTarget.set({ kind: 'target_bots' }, plan.target)
  const active = await countActiveBotsByProfile(services.db)
  for (const { id } of config.profiles) {
    metrics.activeBots.set({ profile: id }, active.get(id) ?? 0)
  }
}

/** Finishes the bots a crash left without a station, and moves those of a removed profile. */
async function repairBots({ services, config, random }: PopulationDeps): Promise<void> {
  for (const playerId of await findBotsWithoutStation(services.db)) {
    await createStationForPlayer(services, playerId)
    services.logger.warn({ playerId }, 'bot_creation_completed')
  }
  const profileIds = config.profiles.map((profile) => profile.id)
  for (const playerId of await findBotsWithoutProfile(services.db, profileIds)) {
    const profile = drawWeighted<BotProfileConfig>(config.profiles, random)
    await saveProfile(services.db, playerId, profile.id)
    services.logger.warn({ playerId, profileId: profile.id }, 'bot_profile_reassigned')
  }
}

/** Retires a number of bots drawn at random from the candidates, and returns how many left. */
async function retireSome(
  { services, metrics, random }: PopulationDeps,
  candidates: readonly string[],
  wanted: number,
  reason: RetirementReason,
  now: Date,
): Promise<number> {
  let retired = 0
  for (const playerId of drawSample(candidates, wanted, random)) {
    if (await retireBot(services.db, playerId, reason, now)) {
      retired += 1
      metrics.retired.inc({ reason })
      services.logger.info({ playerId, reason }, 'bot_retired')
    }
  }
  return retired
}
